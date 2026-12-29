import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { SESSION_SECONDS, SIGN_IN_MS } from "@/lib/idle";
import { sessionStamp } from "@/server/session-stamp";
import { clearFailures, clientIp, lockedMinutes, loginKeys, recordFailure } from "@/server/login-limit";

declare module "next-auth" {
  interface User {
    /** See sessionStamp(). */
    stamp?: string;
  }
}

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
});

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

/** Too many failed sign-ins for this email or IP; the form shows a "try again later" message. */
class LockedError extends CredentialsSignin {
  code = "locked";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt", maxAge: SESSION_SECONDS },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(raw, request) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;
        const { email, password } = parsed.data;
        // Checked here (not only in the login form) so direct calls to the Auth.js endpoint are limited too.
        const keys = loginKeys(email, clientIp(request?.headers));
        if (await lockedMinutes(keys)) throw new LockedError();
        const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email));
        // Compare even when the user is missing so timing does not reveal which emails exist.
        const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
        if (!user || !user.active || !ok) {
          if (await recordFailure(keys)) throw new LockedError();
          return null;
        }
        await clearFailures(email);
        await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, user.id));
        return { id: user.id, name: user.name, email: user.email, stamp: sessionStamp(user.passwordHash) };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      // Only a sign-in sets the stamp; an old cookie can never pick up a newer one.
      if (user?.id) {
        token.sub = user.id;
        token.stamp = user.stamp;
        token.since = Date.now();
      }
      // Renewing the cookie (see IdleLogout) moves its own end, not the time of the sign-in.
      if (typeof token.since !== "number") token.since = (token.iat ?? 0) * 1000;
      return Date.now() - Number(token.since) < SIGN_IN_MS ? token : null;
    },
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      if (typeof token.stamp === "string") session.user.stamp = token.stamp;
      return session;
    },
  },
});
