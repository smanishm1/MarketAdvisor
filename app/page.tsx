import Script from "next/script";

export default function Home() {
  return (
    <>
      <div id="desk"><p className="boot" role="status">Opening your trading desk…</p></div>
      <Script src="/desk.js" type="module" strategy="afterInteractive" />
    </>
  );
}
