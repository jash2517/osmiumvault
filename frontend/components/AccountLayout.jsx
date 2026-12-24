import Head from "next/head";
import Link from "next/link";

export default function AccountLayout({
  title,
  action,
  variant = "default",
  children,
}) {
  return (
    <>
      <Head>
        <title>{title + " · OsmiumVault"}</title>
        <meta name="robots" content="noindex" />
        <link rel="icon" type="image/png" href="/keyhole-constellation.png" />
      </Head>
      <header className={`account-bar account-bar--${variant}`}>
        <Link className="brand" href="/" aria-label="OsmiumVault home">
          <img
            className="mark"
            src="/keyhole-constellation.png"
            alt=""
            width="32"
            height="32"
          />
          <span>
            <span className="brand-prefix">osmium</span>
            <strong>vault</strong>
          </span>
        </Link>
        {action}
      </header>
      <main className={`account-page account-page--${variant}`}>
        {children}
      </main>
    </>
  );
}
