import Head from "next/head";
import Script from "next/script";
import Demo from "../components/Demo";
export default function Home() {
  return (
    <>
      <Head>
        <title>OsmiumVault — Connect once, run anywhere!</title>
        <link rel="icon" type="image/png" href="/keyhole-constellation.png" />
      </Head>
      <Demo />
      <Script src="/demo.js" strategy="afterInteractive" />
    </>
  );
}
