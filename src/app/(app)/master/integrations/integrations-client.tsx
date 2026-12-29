"use client";

import { useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorNote, Field, Pill, btnCls, cn, inputCls } from "@/components/ui";
import { fmtSize } from "@/components/file-attach";
import { useI18n } from "@/i18n/client";
import { fmtDate } from "@/i18n/shared";
import { copyText } from "@/lib/clipboard";
import {
  disconnectDriveAction,
  disconnectGbpAction,
  disconnectSheetsAction,
  moveFilesAction,
  relocateFilesAction,
  removeIntegrationAction,
  saveChatAction,
  saveGbpAction,
  savePlacesAction,
  testDriveAction,
  testGbpAction,
  testPlacesAction,
  testSheetsAction,
} from "@/server/actions/integrations";
import type { DriveFiles } from "@/server/drive";
import type { GbpSummary, PlaceHit, TestState } from "@/server/integrations";
import type { LocationView } from "@/server/review-sync";
import { GbpLocations } from "./gbp-locations";

export type IntegView = {
  /** Cards this role may see and manage. */
  show: { chat: boolean; places: boolean; gbp: boolean };
  places: { hint: string; test: TestState | null } | null;
  gbp: { clientId: string; secretHint: string; connected: boolean; email: string | null; connectedAt: string | null; test: TestState | null } | null;
  drive: {
    connected: boolean;
    email: string | null;
    connectedAt: string | null;
    test: TestState | null;
    /** Why the last try to connect something else failed. */
    attempt: TestState | null;
    folder: { id: string; name: string | null; shared: boolean } | null;
    /** Files are still in an earlier folder. */
    old: boolean;
    files: DriveFiles;
  } | null;
  /** May paste the link of a spreadsheet in Survey results. */
  canBook: boolean;
  sheets: { connected: boolean; email: string | null; connectedAt: string | null; test: TestState | null } | null;
  locations: LocationView[];
  branches: { id: string; name: string }[];
  chat: { hint: string; test: TestState | null } | null;
  chatFromEnv: boolean;
  /** Null while APP_URL is not set. */
  redirectUri: string | null;
  oauthPossible: boolean;
  notice: "connected" | "failed" | "denied" | "state" | "noclient" | "nohttps" | "noappurl" | null;
  driveNotice: "connected" | "failed" | "denied" | "state" | "noclient" | "nohttps" | "noappurl" | "account" | "shared" | null;
  sheetsNotice: "connected" | "failed" | "denied" | "state" | "noclient" | "nohttps" | "noappurl" | null;
};

const PLAYGROUND = "https://developers.google.com/oauthplayground";

function Status({ configured, test }: { configured: boolean; test: TestState | null }) {
  const { t, locale } = useI18n();
  if (!configured) return <Pill>{t("integ.stNone")}</Pill>;
  if (!test) return <Pill tone="warn">{t("integ.stUntested")}</Pill>;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Pill tone={test.ok ? "ok" : "special"}>{test.ok ? t("integ.stOk") : t("integ.stFail")}</Pill>
      <span className="text-xs text-muted">{t("integ.testedAt", { date: fmtDate(test.at, locale, true) })}</span>
    </span>
  );
}

/** Result of the last test: success line, or what went wrong and Google's own words. */
function TestNote({ test }: { test: TestState | null }) {
  const { t } = useI18n();
  if (!test || test.ok) return null;
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-special-soft px-3 py-2 text-[13px] text-special" role="alert">
      <span className="font-semibold">{t(`integ.code.${test.code}`)}</span>
      {test.detail ? <span className="font-mono text-xs break-words opacity-80">{test.detail}</span> : null}
    </div>
  );
}

function Steps({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-[13px] text-soft">
      <summary className="cursor-pointer font-bold text-ink">{title}</summary>
      <ol className="mt-2 mb-0 flex list-decimal flex-col gap-1.5 pl-5">{children}</ol>
    </details>
  );
}

function CopyField({ value }: { value: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <span className="mt-1 flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-lg bg-white px-2 py-1 text-xs">{value}</code>
      <button
        type="button"
        className={btnCls("outline", "sm")}
        onClick={async () => {
          setDone(await copyText(value));
          setTimeout(() => setDone(false), 1500);
        }}
      >
        {done ? t("integ.copied") : t("integ.copy")}
      </button>
    </span>
  );
}

function Section({ id, title, sub, status, children }: { id?: string; title: string; sub: string; status: ReactNode; children: ReactNode }) {
  return (
    <Card id={id} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="m-0 text-lg font-extrabold">{title}</h2>
          <span className="max-w-[720px] text-[13px] text-muted">{sub}</span>
        </div>
        {status}
      </div>
      {children}
    </Card>
  );
}

export function IntegrationsClient({ view }: { view: IntegView }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-4">
      {view.notice ? (
        view.notice === "connected" ? (
          <p className="m-0 rounded-xl bg-ok-soft px-3 py-2 text-[13px] font-semibold text-ok">{t("integ.notice.connected")}</p>
        ) : (
          <ErrorNote>{t(`integ.notice.${view.notice}`)}</ErrorNote>
        )
      ) : null}
      {view.driveNotice === "connected" || view.driveNotice === "shared" ? (
        <p className="m-0 rounded-xl bg-ok-soft px-3 py-2 text-[13px] font-semibold text-ok">{t(view.driveNotice === "shared" ? "integ.drive.sharedOk" : "integ.drive.connected")}</p>
      ) : view.driveNotice ? (
        <ErrorNote>{view.driveNotice === "account" ? t("integ.code.driveAccount") : view.driveNotice === "failed" ? t("integ.drive.failed") : t(`integ.notice.${view.driveNotice}`)}</ErrorNote>
      ) : null}
      {view.sheetsNotice === "connected" ? (
        <p className="m-0 rounded-xl bg-ok-soft px-3 py-2 text-[13px] font-semibold text-ok">
          {t("integ.sheets.connected")}{" "}
          {view.canBook ? (
            <Link href="/surveys" className="underline">
              {t("integ.sheets.next")}
            </Link>
          ) : (
            t("integ.sheets.nextOther")
          )}
        </p>
      ) : view.sheetsNotice ? (
        <ErrorNote>{view.sheetsNotice === "failed" ? t("integ.sheets.failed") : t(`integ.notice.${view.sheetsNotice}`)}</ErrorNote>
      ) : null}
      <p className="m-0 text-[13px] text-muted">{t("integ.secretNote")}</p>
      {view.show.chat ? <ChatSection view={view} /> : null}
      {view.show.places ? <PlacesSection view={view} /> : null}
      {view.show.gbp ? <GbpSection view={view} /> : null}
      {view.drive ? <DriveSection view={view} drive={view.drive} /> : null}
      {view.sheets ? <SheetsSection view={view} sheets={view.sheets} /> : null}
    </div>
  );
}

/* ---------------- Google Chat ---------------- */

function ChatSection({ view }: { view: IntegView }) {
  const { t } = useI18n();
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [test, setTest] = useState<TestState | null>(view.chat?.test ?? null);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const run = (value: string) =>
    start(async () => {
      setErr("");
      const r = await saveChatAction(value);
      if (!r.ok) return setErr(t(r.error));
      setTest(r.test);
      if (r.test.ok) setUrl("");
      router.refresh();
    });
  return (
    <Section title={t("integ.chatTitle")} sub={t("integ.chatSub")} status={<Status configured={Boolean(view.chat)} test={view.chat ? test : null} />}>
      <Steps title={t("integ.howTo")}>
        <li>{t("integ.chatS1")}</li>
        <li>{t("integ.chatS2")}</li>
        <li>{t("integ.chatS3")}</li>
      </Steps>
      {view.chatFromEnv ? <p className="m-0 text-[13px] text-muted">{t("integ.chatEnv")}</p> : null}
      <Field label={t("integ.webhook")} hint={view.chat ? t("integ.saved", { hint: view.chat.hint }) : undefined}>
        <input
          className={inputCls}
          type="password"
          autoComplete="off"
          value={url}
          placeholder="https://chat.googleapis.com/v1/spaces/…/messages?key=…&token=…"
          onChange={(e) => setUrl(e.target.value)}
        />
      </Field>
      <TestNote test={test} />
      {test?.ok && !pending ? <span className="text-[13px] font-bold text-ok">{t("integ.chatOk")}</span> : null}
      <ErrorNote>{err}</ErrorNote>
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending || !url.trim()} onClick={() => run(url)}>
          {t("integ.testSave")}
        </Button>
        {view.chat ? (
          <>
            <Button variant="outline" disabled={pending} onClick={() => run("")}>
              {t("integ.sendTest")}
            </Button>
            <RemoveButton which="chat" />
          </>
        ) : null}
      </div>
    </Section>
  );
}

/* ---------------- Places API ---------------- */

function PlacesSection({ view }: { view: IntegView }) {
  const { t } = useI18n();
  const router = useRouter();
  const [key, setKey] = useState("");
  const [query, setQuery] = useState("Audy Dental");
  const [test, setTest] = useState<TestState | null>(view.places?.test ?? null);
  const [hits, setHits] = useState<PlaceHit[] | null>(null);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  return (
    <Section title={t("integ.placesTitle")} sub={t("integ.placesSub")} status={<Status configured={Boolean(view.places)} test={view.places ? test : null} />}>
      <Steps title={t("integ.howTo")}>
        <li>{t("integ.placesS1")}</li>
        <li>{t("integ.placesS2")}</li>
        <li>{t("integ.placesS3")}</li>
        <li>{t("integ.placesS4")}</li>
      </Steps>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_260px]">
        <Field label={t("integ.apiKey")} hint={view.places ? t("integ.saved", { hint: view.places.hint }) : undefined}>
          <input className={inputCls} type="password" autoComplete="off" value={key} placeholder="AIza…" onChange={(e) => setKey(e.target.value)} />
        </Field>
        <Field label={t("integ.query")}>
          <input className={inputCls} value={query} onChange={(e) => setQuery(e.target.value)} />
        </Field>
      </div>
      <TestNote test={test} />
      <ErrorNote>{err}</ErrorNote>
      {hits ? (
        hits.length ? (
          <div className="flex flex-col gap-1 rounded-xl border border-line p-2">
            <span className="px-1 text-[13px] font-bold text-ok">{t("integ.placesFound", { n: hits.length })}</span>
            {hits.map((h) => (
              <div key={h.id} className="flex flex-col rounded-lg px-1 py-1 text-[13px]">
                <span className="font-semibold">{h.name}</span>
                <span className="text-muted">{h.address}</span>
                <span className="font-mono text-xs text-soft">Place ID: {h.id}</span>
              </div>
            ))}
          </div>
        ) : (
          <span className="text-[13px] text-muted">{t("integ.placesNone")}</span>
        )
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={pending || (!key.trim() && !view.places)}
          onClick={() =>
            start(async () => {
              setErr("");
              const r = await testPlacesAction(key, query);
              if (!r.ok) return setErr(t(r.error));
              setTest(r.test);
              setHits(r.test.ok ? r.places : null);
              router.refresh();
            })
          }
        >
          {t("integ.test")}
        </Button>
        <Button
          disabled={pending || !key.trim()}
          onClick={() =>
            start(async () => {
              setErr("");
              const r = await savePlacesAction(key);
              if (!r.ok) return setErr(t(r.error));
              setTest(r.test);
              setKey("");
              router.refresh();
            })
          }
        >
          {t("integ.save")}
        </Button>
        {view.places ? <RemoveButton which="places" /> : null}
      </div>
      <p className="m-0 text-xs text-muted">{t("integ.placesCost")}</p>
    </Section>
  );
}

/* ---------------- Business Profile API ---------------- */

function GbpSection({ view }: { view: IntegView }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const g = view.gbp;
  const [clientId, setClientId] = useState(g?.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [token, setToken] = useState("");
  const [test, setTest] = useState<TestState | null>(g?.test ?? null);
  const [summary, setSummary] = useState<GbpSummary | null>(null);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const after = (r: { test?: TestState; summary?: GbpSummary }) => {
    if (r.test) setTest(r.test);
    setSummary(r.summary ?? null);
    setSecret("");
    setToken("");
    router.refresh();
  };
  return (
    <Section id="gbp" title={t("integ.gbpTitle")} sub={t("integ.gbpSub")} status={<Status configured={Boolean(g?.connected)} test={g?.connected ? test : null} />}>
      <Steps title={t("integ.howTo")}>
        <li>
          {t("integ.gbpS1")}{" "}
          <a className="font-semibold text-brand-dark underline" href="https://developers.google.com/my-business/content/prereqs" target="_blank" rel="noreferrer">
            {t("integ.gbpS1Link")}
          </a>
        </li>
        <li>{t("integ.gbpS2")}</li>
        <li>{t("integ.gbpS3")}</li>
        <li>
          {t("integ.gbpS4")}
          {view.redirectUri ? <CopyField value={view.redirectUri} /> : null}
          <CopyField value={PLAYGROUND} />
        </li>
        <li>{t("integ.gbpS5")}</li>
        <li>{view.oauthPossible ? t("integ.gbpS6Oauth") : t("integ.gbpS6Paste")}</li>
      </Steps>
      {g?.connected ? (
        <p className="m-0 text-[13px] text-soft">
          {g.email ? t("integ.gbpAs", { email: g.email }) : t("integ.gbpAsToken")}
          {g.connectedAt ? ` · ${fmtDate(g.connectedAt, locale, true)}` : ""}
        </p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={t("integ.clientId")}>
          <input className={inputCls} autoComplete="off" value={clientId} placeholder="1234…apps.googleusercontent.com" onChange={(e) => setClientId(e.target.value.trim())} />
        </Field>
        <Field label={t("integ.clientSecret")} hint={g ? t("integ.saved", { hint: g.secretHint }) : undefined}>
          <input className={inputCls} type="password" autoComplete="off" value={secret} placeholder="GOCSPX-…" onChange={(e) => setSecret(e.target.value)} />
        </Field>
      </div>
      <Field label={t("integ.refreshToken")} hint={t("integ.refreshHint")}>
        <input className={inputCls} type="password" autoComplete="off" value={token} placeholder="1//0…" onChange={(e) => setToken(e.target.value)} />
      </Field>
      <TestNote test={g?.connected || token ? test : null} />
      {summary ? (
        <div className="rounded-xl bg-ok-soft px-3 py-2 text-[13px] text-ok">
          <span className="font-semibold">{t("integ.gbpSummary", { accounts: summary.accounts, locations: summary.locations })}</span>
          {summary.sample.length ? <span className="block text-xs">{summary.sample.join(" · ")}</span> : null}
        </div>
      ) : null}
      <ErrorNote>{err}</ErrorNote>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={pending || !clientId || (!secret && !g) || (Boolean(g) && clientId === g?.clientId && !secret && !token)}
          onClick={() =>
            start(async () => {
              setErr("");
              const r = await saveGbpAction({ clientId, clientSecret: secret, refreshToken: token });
              if (!r.ok) return setErr(t(r.error));
              after(r);
            })
          }
        >
          {token ? t("integ.saveConnect") : t("integ.save")}
        </Button>
        {g && view.oauthPossible ? (
          <a href="/api/integrations/google/start" className={cn(btnCls("primary"), "!bg-navy")}>
            {g.connected ? t("integ.gbpReconnect") : t("integ.gbpConnect")}
          </a>
        ) : null}
        {g?.connected ? (
          <>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setErr("");
                  const r = await testGbpAction();
                  if (!r.ok) return setErr(t(r.error));
                  after(r);
                })
              }
            >
              {t("integ.test")}
            </Button>
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() =>
                window.confirm(t("integ.disconnectConfirm")) &&
                start(async () => {
                  await disconnectGbpAction();
                  setSummary(null);
                  router.refresh();
                })
              }
            >
              {t("integ.disconnect")}
            </Button>
          </>
        ) : null}
        {g ? <RemoveButton which="gbp" /> : null}
      </div>
      {!view.oauthPossible ? <p className="m-0 text-xs text-muted">{t(view.redirectUri ? "integ.noHttps" : "integ.notice.noappurl")}</p> : null}
      {g?.connected ? <GbpLocations locations={view.locations} branches={view.branches} /> : null}
    </Section>
  );
}

/* ---------------- Google Drive ---------------- */

function DriveSection({ view, drive }: { view: IntegView; drive: NonNullable<IntegView["drive"]> }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [err, setErr] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const { files } = drive;
  const move = (action: typeof moveFilesAction) =>
    start(async () => {
      setErr("");
      let total = 0;
      setProgress(0);
      // Each call moves files for up to 25 seconds; go on until none is left or none could be moved.
      for (;;) {
        const r = await action().catch(() => null);
        if (!r?.ok) setErr(t(r?.error ?? "common.failed"));
        else setProgress((total += r.moved));
        if (r?.ok && r.test) setErr([t(`integ.code.${r.test.code}`), r.test.detail].filter(Boolean).join(" "));
        if (!r?.ok || r.test || !r.left || !r.moved) break;
      }
      setProgress(null);
      router.refresh();
    });
  return (
    <Section id="drive" title={t("integ.drive.title")} sub={t("integ.drive.sub")} status={<Status configured={drive.connected || Boolean(drive.test)} test={drive.test} />}>
      <Steps title={t("integ.drive.howTo")}>
        <li>{t("integ.drive.s1")}</li>
        <li>{t("integ.drive.s2")}</li>
        <li>{t("integ.drive.s3")}</li>
        <li>{t("integ.drive.s4")}</li>
        <li>
          {t("integ.drive.s5")}
          {view.redirectUri ? <CopyField value={view.redirectUri} /> : null}
        </li>
        <li>{t("integ.drive.s6")}</li>
      </Steps>
      <Steps title={t("integ.drive.sharedHowTo")}>
        <li>{t("integ.drive.sh1")}</li>
        <li>{t("integ.drive.sh2")}</li>
        <li>{t("integ.drive.sh3")}</li>
        <li>{t("integ.drive.sh4")}</li>
        <li>{t("integ.drive.sh5")}</li>
        <li className="list-none">{t("integ.drive.shAlt")}</li>
      </Steps>
      {drive.connected ? (
        <p className="m-0 text-[13px] text-soft">
          {drive.email ? t("integ.gbpAs", { email: drive.email }) : t("integ.stOk")}
          {drive.connectedAt ? ` · ${fmtDate(drive.connectedAt, locale, true)}` : ""}
        </p>
      ) : drive.email && files.moved ? (
        <ErrorNote>{t("integ.drive.lost", { n: files.moved, email: drive.email })}</ErrorNote>
      ) : null}
      {drive.connected && drive.folder ? (
        <p className="m-0 text-[13px]">
          {t("integ.drive.place")}{" "}
          <a href={`https://drive.google.com/drive/folders/${drive.folder.id}`} target="_blank" rel="noreferrer" className="font-semibold text-navy underline">
            {drive.folder.shared ? "Shared Drive" : "My Drive"} › {drive.folder.name ?? "PEQM-Portal - Lampiran komplain"}
          </a>
        </p>
      ) : null}
      <p className="m-0 text-[13px]">
        {t("integ.drive.count", { moved: files.moved, waiting: files.waiting, size: files.waiting ? fmtSize(files.waitingBytes) : "0 KB" })}
      </p>
      <TestNote test={drive.test} />
      {drive.attempt ? (
        <div className="flex flex-col gap-1">
          <span className="text-[13px]">{t("integ.drive.attempt", { date: fmtDate(drive.attempt.at, locale, true) })}</span>
          <TestNote test={drive.attempt} />
        </div>
      ) : null}
      {drive.connected && drive.old ? <p className="m-0 rounded-xl bg-warn-soft px-3 py-2 text-[13px]">{t("integ.drive.old")}</p> : null}
      <ErrorNote>{err}</ErrorNote>
      <div className="flex flex-wrap items-center gap-2">
        {view.gbp && view.oauthPossible ? (
          <>
            <a href="/api/integrations/google/start?for=drive" className={cn(btnCls("primary"), "!bg-navy")}>
              {drive.connected ? t("integ.gbpReconnect") : t("integ.drive.connect")}
            </a>
            <a href="/api/integrations/google/start?for=shared" className={btnCls("outline")}>
              {drive.folder?.shared ? t("integ.drive.sharedOther") : t("integ.drive.shared")}
            </a>
          </>
        ) : null}
        {drive.connected && drive.old ? (
          <Button disabled={pending} onClick={() => move(relocateFilesAction)}>
            {progress === null ? t("integ.drive.oldMove") : t("integ.drive.moving", { n: progress })}
          </Button>
        ) : null}
        {drive.connected ? (
          <>
            {files.waiting ? (
              <Button disabled={pending} onClick={() => move(moveFilesAction)}>
                {progress === null ? t("integ.drive.move", { n: files.waiting }) : t("integ.drive.moving", { n: progress })}
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setErr("");
                  const r = await testDriveAction();
                  if (!r.ok) return setErr(t(r.error));
                  router.refresh();
                })
              }
            >
              {t("integ.test")}
            </Button>
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() =>
                window.confirm(t(files.moved ? "integ.drive.disconnectFiles" : "integ.drive.disconnectConfirm", { n: files.moved })) &&
                start(async () => {
                  await disconnectDriveAction();
                  router.refresh();
                })
              }
            >
              {t("integ.disconnect")}
            </Button>
          </>
        ) : null}
      </div>
      {!view.gbp ? <p className="m-0 text-xs text-muted">{t("integ.drive.needClient")}</p> : !view.oauthPossible ? <p className="m-0 text-xs text-muted">{t(view.redirectUri ? "integ.drive.needHttps" : "integ.notice.noappurl")}</p> : null}
    </Section>
  );
}

/* ---------------- Google Sheets ---------------- */

function SheetsSection({ view, sheets }: { view: IntegView; sheets: NonNullable<IntegView["sheets"]> }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  return (
    <Section id="sheets" title={t("integ.sheets.title")} sub={t("integ.sheets.sub")} status={<Status configured={sheets.connected || Boolean(sheets.test)} test={sheets.test} />}>
      <Steps title={t("integ.drive.howTo")}>
        <li>{t("integ.sheets.s1")}</li>
        <li>{t("integ.sheets.s2")}</li>
        <li>{t("integ.sheets.s3")}</li>
        <li>{t("integ.sheets.s4")}</li>
        <li>
          {t("integ.drive.s5")}
          {view.redirectUri ? <CopyField value={view.redirectUri} /> : null}
        </li>
        <li>{t("integ.sheets.s6")}</li>
        <li>{t("integ.sheets.s7")}</li>
      </Steps>
      {sheets.connected ? (
        <p className="m-0 text-[13px] text-soft">
          {sheets.email ? t("integ.gbpAs", { email: sheets.email }) : t("integ.stOk")}
          {sheets.connectedAt ? ` · ${fmtDate(sheets.connectedAt, locale, true)}` : ""}
        </p>
      ) : null}
      <TestNote test={sheets.test} />
      <ErrorNote>{err}</ErrorNote>
      <div className="flex flex-wrap items-center gap-2">
        {view.gbp && view.oauthPossible ? (
          <a href="/api/integrations/google/start?for=sheets" className={cn(btnCls("primary"), "!bg-navy")}>
            {sheets.connected ? t("integ.gbpReconnect") : t("integ.sheets.connect")}
          </a>
        ) : null}
        {sheets.connected ? (
          <>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setErr("");
                  const r = await testSheetsAction();
                  if (!r.ok) return setErr(t(r.error));
                  router.refresh();
                })
              }
            >
              {t("integ.test")}
            </Button>
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() =>
                window.confirm(t("integ.sheets.disconnectConfirm")) &&
                start(async () => {
                  await disconnectSheetsAction();
                  router.refresh();
                })
              }
            >
              {t("integ.disconnect")}
            </Button>
          </>
        ) : null}
      </div>
      {!view.gbp ? <p className="m-0 text-xs text-muted">{t("integ.sheets.needClient")}</p> : !view.oauthPossible ? <p className="m-0 text-xs text-muted">{t(view.redirectUri ? "integ.sheets.needHttps" : "integ.notice.noappurl")}</p> : null}
    </Section>
  );
}

function RemoveButton({ which }: { which: "places" | "gbp" | "chat" }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      className="!text-special"
      disabled={pending}
      onClick={() =>
        window.confirm(t("integ.removeConfirm")) &&
        start(async () => {
          const r = await removeIntegrationAction(which);
          if (!r.ok) return window.alert(t(r.error));
          router.refresh();
        })
      }
    >
      {t("integ.remove")}
    </Button>
  );
}
