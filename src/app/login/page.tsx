import Image from "next/image";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/session";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/");
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="flex w-full max-w-[420px] flex-col gap-6 rounded-[20px] bg-white p-8 shadow-[0_10px_30px_rgba(16,60,70,0.10)]">
        <div className="flex items-center gap-3">
          <Image src="/logo.png" alt="Audy Dental" width={278} height={159} priority className="h-12 w-auto" />
          <span className="border-l border-line pl-3 text-[15px] font-extrabold text-navy">Complaint Hub</span>
        </div>
        <LoginForm />
      </div>
    </main>
  );
}
