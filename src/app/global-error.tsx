"use client";

/** Last resort, when even the root layout failed: no styles or translations are available here. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const code = error && typeof error === "object" && "digest" in error ? String(error.digest) : "";
  return (
    <html lang="id">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: "18vh 24px", display: "flex", justifyContent: "center", background: "#f2f7f8", color: "#16303a" }}>
        <title>PEQM-Portal</title>
        <main role="alert" style={{ maxWidth: 440 }}>
          <h1 style={{ fontSize: 22 }}>Halaman ini gagal dimuat</h1>
          <p>Biasanya karena koneksi ke server terputus sebentar. Coba lagi. Kalau masih muncul, hubungi IT Admin.</p>
          <button type="button" onClick={() => retry()} style={{ font: "inherit", fontWeight: 700, padding: "12px 20px", borderRadius: 999, border: 0, background: "#0d7f6f", color: "#fff", cursor: "pointer" }}>
            Coba lagi
          </button>
          {code ? <p style={{ fontSize: 12 }}>Kode error: {code}</p> : null}
        </main>
      </body>
    </html>
  );
}
