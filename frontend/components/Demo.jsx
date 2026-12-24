function Brand() {
  return (
    <a className="brand" href="#home" aria-label="OsmiumVault home">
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
    </a>
  );
}

function Header() {
  return (
    <header>
      <Brand />
      <nav>
        <a href="#home">Overview</a>
        <a href="#flow">How it works</a>
        <a href="#try">Sandbox</a>
        <a className="account-nav" href="/vault">
          My vault
        </a>
      </nav>
    </header>
  );
}

function VideoHero() {
  return (
    <section className="videoStory" id="home" aria-label="OsmiumVault introduction">
      <div className="videoStage">
        <video
          className="heroVideo"
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          aria-label="A memory core expands into a network connecting AI assistants"
          onLoadedMetadata={(event) => {
            if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
              event.currentTarget.pause();
            }
          }}
          onTimeUpdate={(event) => {
            const stage = event.currentTarget.closest(".videoStage");
            stage?.classList.toggle(
              "videoCleanPass",
              event.currentTarget.currentTime >= 3,
            );
          }}
        >
          <source
            src="/osmiumvault-hero-enhanced-1080p.mp4"
            type="video/mp4"
          />
        </video>
        <div className="videoAtmosphere" aria-hidden="true" />
        <div className="videoBottomCleanup" aria-hidden="true" />
      </div>
    </section>
  );
}

function OrbitalHero() {
  return (
    <div className="story" id="universe">
      <section className="pin">
        <div className="top">
          <h1>Connect once, run anywhere!</h1>
          <p id="lead">
            One private vault for your AI coding agents. Save a decision in GPT
            and pick up in Claude.
          </p>
        </div>
        <canvas
          className="sky"
          aria-label="AI tools orbit OsmiumVault as a project decision moves from GPT to Claude"
        ></canvas>
        <div className="foot mono">
          <span>GPT　→　Vault　→　Claude</span>
          <a href="#core">Follow a memory ↓</a>
          <span>Interactive concept</span>
        </div>
      </section>
    </div>
  );
}
// The six memory layers sit directly on the engraved base, ordered bottom to top.
const cubeLayers = [
  { name: "base", engraving: "OSMIUMVAULT", glass: false },
  { name: "Access", engraving: "", glass: true },
  { name: "Preferences", engraving: "", glass: false },
  { name: "Next task", engraving: "", glass: true },
  { name: "Progress", engraving: "", glass: false },
  { name: "Knowledge", engraving: "", glass: true },
  { name: "Project", engraving: "", glass: false },
];

function CubeSlab({ layer }) {
  const className = layer.glass ? "slab glass" : "slab";
  return (
    <div className={className} data-layer={layer.name}>
      <span className="etch">{layer.engraving}</span>
      <span className="laserOrigin" />
    </div>
  );
}

function MemoryCore() {
  return (
    <div className="story" id="core">
      <section className="pin coreStage">
        <div>
          <small>Inside OsmiumVault</small>
          <h2>
            One memory.
            <br />
            Every AI.
          </h2>
          <p>
            Your projects, preferences and progress, organized into memories
            that travel with you.
          </p>
          <div className="tabs" id="layers"></div>
          <div className="readout" aria-live="polite"></div>
        </div>
        <div className="mechanism">
          <div className="stack" aria-hidden="true">
            {cubeLayers.map((layer) => (
              <CubeSlab key={layer.name} layer={layer} />
            ))}
          </div>
          <div className="annotation" aria-hidden="true"></div>
        </div>
      </section>
    </div>
  );
}

function SectionLabel({ title, subtitle }) {
  return (
    <div className="row">
      <b>{title}</b>
      {subtitle}
    </div>
  );
}

function ConnectBridge() {
  return (
    <section className="section" id="flow">
      <SectionLabel title="01 / Connect" subtitle="Selective sharing" />
      <h2>One vault between tools.</h2>
      <p>
        Connect each compatible agent once through Model Context Protocol (MCP).
        Let GPT save project decisions and give Claude permission to read them.
      </p>
      <div className="panel">
        <div className="bridge">
          <canvas
            id="wave"
            aria-label="GPT shares selected memories through the vault with Claude"
          ></canvas>
          <div className="packet" tabIndex="0">
            AI Study Assistant
          </div>
          <div className="names mono">
            <span>GPT</span>
            <span>OsmiumVault</span>
            <span>Claude</span>
          </div>
          <p
            className="handoff-steps"
            aria-label="Save here, recall there, see it in your vault"
          >
            <span>Save here</span>
            <span aria-hidden="true">→</span>
            <span>Recall there</span>
            <span aria-hidden="true">→</span>
            <span>See it in your vault</span>
          </p>
        </div>
        <div className="trace" id="path" role="status"></div>
      </div>
      <p>
        Choose what Claude can read. Turn a memory off to keep it in the vault.
      </p>
      <div id="shares" className="wrap"></div>
      <input hidden type="checkbox" id="allow" defaultChecked />
    </section>
  );
}

function CaptureReview() {
  return (
    <section className="section" id="save">
      <SectionLabel title="02 / Save" subtitle="Review before saving" />
      <h2>Remember what matters.</h2>
      <p>See how an assistant can suggest memories for you to save.</p>
      <div className="panel paper">
        <small>You → GPT</small>
        <div className="source"></div>
        <button className="primary" id="extract">
          Show example memories ↓
        </button>
        <div id="extracted"></div>
        <div role="status" id="receipt"></div>
      </div>
    </section>
  );
}

function RecallComparison() {
  return (
    <section className="section" id="recall">
      <SectionLabel
        title="03 / Recall"
        subtitle="Same prompt · Different context"
      />
      <h2>Never start from zero again.</h2>
      <p>Compare a fresh chat with one that can read your approved memories.</p>
      <div className="tabs" id="cases"></div>
      <div className="pair">
        <div className="box">
          <small>Claude / Without memory</small>
          <p className="question"></p>
          <div className="reply"></div>
        </div>
        <div className="box">
          <small>Claude / With OsmiumVault</small>
          <p className="question"></p>
          <div className="reply"></div>
          <div className="wrap" id="used"></div>
          <div id="preview"></div>
        </div>
      </div>
      <br />
      <button id="replay">Replay comparison ↻</button>
    </section>
  );
}

function GuidedSandbox() {
  return (
    <section className="section" id="try">
      <SectionLabel title="Interactive sandbox" subtitle="Local simulation" />
      <h2>Try it yourself.</h2>
      <p>
        Move a memory between two agents. Extraction and replies are simulated.
        Your changes stay in this tab until you reload.
      </p>
      <div className="panel box work" id="vault">
        <div className="flex">
          <small>OsmiumVault</small>
          <button id="reset">Reset demo ↻</button>
        </div>
        <div className="steps"></div>
        <div id="stage"></div>
        <div id="status" role="status" className="note"></div>
        <div className="actions" id="moves"></div>
      </div>
    </section>
  );
}

function Closing() {
  return (
    <section className="section end">
      <h2>Your memory. Your call.</h2>
      <p>
        Keep the decisions, change who can read them, and take your project
        context with you.
      </p>
      <a href="#home" className="mono">
        Back to the core ↑
      </a>
    </section>
  );
}

function Footer() {
  return (
    <footer>
      <Brand />
      <a href="#try">Open sandbox ↗</a>
    </footer>
  );
}

export default function Demo() {
  return (
    <>
      <canvas className="starfield" aria-hidden="true" />
      <Header />
      <main>
        <VideoHero />
        <OrbitalHero />
        <MemoryCore />
        <ConnectBridge />
        <CaptureReview />
        <RecallComparison />
        <GuidedSandbox />
        <Closing />
      </main>
      <Footer />
    </>
  );
}
