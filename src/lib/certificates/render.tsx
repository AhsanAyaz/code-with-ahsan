import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import QRCode from "qrcode";
import type { CertificateRole } from "./index";

export const CERTIFICATE_SIZE = { width: 2000, height: 1414 } as const; // A4 landscape ratio

// Paths are literal so Next's file tracing bundles these into the serverless function.
const FONT_DIR = path.join(process.cwd(), "src/assets/fonts");
const LOGO_PATH = path.join(process.cwd(), "src/assets/images/certificate-logo.jpg");

let assetsPromise: Promise<{
  fonts: { name: string; data: Buffer; weight: 400 | 600 | 700; style: "normal" }[];
  logo: string;
}> | null = null;

function loadAssets() {
  assetsPromise ??= Promise.all([
    readFile(path.join(FONT_DIR, "Inter-Regular.ttf")),
    readFile(path.join(FONT_DIR, "Inter-SemiBold.ttf")),
    readFile(path.join(FONT_DIR, "PlayfairDisplay-Bold.ttf")),
    readFile(LOGO_PATH),
  ]).then(([inter, interSemi, playfair, logo]) => ({
    fonts: [
      { name: "Inter", data: inter, weight: 400, style: "normal" },
      { name: "Inter", data: interSemi, weight: 600, style: "normal" },
      { name: "Playfair", data: playfair, weight: 700, style: "normal" },
    ],
    logo: `data:image/jpeg;base64,${logo.toString("base64")}`,
  }));
  assetsPromise.catch(() => (assetsPromise = null));
  return assetsPromise;
}

export interface CertificateRenderData {
  id: string;
  role: CertificateRole;
  name: string;
  eventTitle: string;
  eventDateLabel: string;
  verifyUrl: string;
}

// Palette pulled from the neon CWA logo, on a warm paper body.
const NAVY = "#0b1020";
const INK = "#0f172a";
const MUTED = "#64748b";
const PAPER = "#fdfcf8";
const CYAN = "#22d3ee";
const VIOLET = "#8b5cf6";
const PINK = "#e879f9";
const NEON = `linear-gradient(90deg, ${CYAN} 0%, ${VIOLET} 55%, ${PINK} 100%)`;

const PANEL_W = 620;

const COPY: Record<CertificateRole, { kind: string; lead: string; body: string; label: string }> = {
  participant: {
    kind: "Certificate of Participation",
    lead: "Proudly presented to",
    body: "for attending and taking part in",
    label: "Participant",
  },
  speaker: {
    kind: "Certificate of Appreciation",
    lead: "Gratefully presented to",
    body: "for sharing their knowledge as a speaker at",
    label: "Speaker",
  },
};

function nameFontSize(name: string): number {
  if (name.length <= 16) return 128;
  if (name.length <= 22) return 108;
  if (name.length <= 30) return 88;
  return 70;
}

/** Pointy-top hexagon points, echoing the logo's hexagon. */
function hex(cx: number, cy: number, r: number): string {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 180) * (60 * i - 90);
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
}

/** Nested hexagon rings, used as a glow motif on the panel and a watermark on the body. */
function HexRings({
  size,
  rings,
  stroke,
  opacity,
  gradientId = "hex-neon-grad",
}: {
  size: number;
  rings: number;
  stroke: string;
  opacity: number;
  gradientId?: string;
}) {
  const c = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      {stroke === "neon" ? (
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={CYAN} />
            <stop offset="0.55" stopColor={VIOLET} />
            <stop offset="1" stopColor={PINK} />
          </linearGradient>
        </defs>
      ) : null}
      {Array.from({ length: rings }, (_, i) => (
        <polygon
          key={i}
          points={hex(c, c, c - 4 - i * (c / (rings + 1)))}
          fill="none"
          stroke={stroke === "neon" ? `url(#${gradientId})` : stroke}
          strokeOpacity={opacity}
          strokeWidth={i === 0 ? 4 : 2}
        />
      ))}
    </svg>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", marginTop: 34 }}>
      <div
        style={{ display: "flex", fontSize: 19, letterSpacing: 4, color: CYAN, fontWeight: 600 }}
      >
        {label.toUpperCase()}
      </div>
      <div style={{ display: "flex", fontSize: 30, color: "#f1f5f9", marginTop: 6 }}>{value}</div>
    </div>
  );
}

export async function renderCertificatePng(data: CertificateRenderData): Promise<Buffer> {
  const { fonts, logo } = await loadAssets();
  const copy = COPY[data.role];
  const verifyHost = `${new URL(data.verifyUrl).host.replace(/^www\./, "")}/certificates`;
  const qrSvg = await QRCode.toString(data.verifyUrl, {
    type: "svg",
    margin: 0,
    errorCorrectionLevel: "M",
    color: { dark: INK, light: "#00000000" },
  });
  const qr = `data:image/svg+xml;base64,${Buffer.from(qrSvg).toString("base64")}`;

  const image = new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        fontFamily: "Inter",
        background: PAPER,
      }}
    >
      {/* ── Brand panel ─────────────────────────────────────────── */}
      <div
        style={{
          width: PANEL_W,
          height: "100%",
          display: "flex",
          flexDirection: "column",
          position: "relative",
          overflow: "hidden",
          padding: "110px 80px 90px",
          background: `radial-gradient(circle at 30% 18%, rgba(139,92,246,0.45) 0%, rgba(11,16,32,0) 45%), radial-gradient(circle at 85% 95%, rgba(34,211,238,0.28) 0%, rgba(11,16,32,0) 40%), linear-gradient(165deg, ${NAVY} 0%, #141a3c 60%, #1f1444 100%)`,
        }}
      >
        <div style={{ position: "absolute", left: -140, bottom: -260, display: "flex" }}>
          <HexRings size={760} rings={6} stroke="neon" opacity={0.3} />
        </div>

        {/* Soft radial halo behind the logo (avoids expensive SVG box-shadow Gaussian blur in resvg-wasm) */}
        <div
          style={{
            position: "absolute",
            left: 10,
            top: 40,
            width: 340,
            height: 340,
            borderRadius: 170,
            display: "flex",
            background:
              "radial-gradient(circle, rgba(139,92,246,0.55) 0%, rgba(139,92,246,0.22) 45%, rgba(139,92,246,0) 72%)",
          }}
        />

        {/* eslint-disable-next-line @next/next/no-img-element -- rendered by next/og, not the browser */}
        <img
          src={logo}
          alt="Code with Ahsan logo"
          width={200}
          height={200}
          style={{ borderRadius: 44, position: "relative" }}
        />
        <div
          style={{
            display: "flex",
            marginTop: 40,
            fontSize: 30,
            fontWeight: 600,
            color: "#ffffff",
            letterSpacing: 6,
          }}
        >
          CODE WITH AHSAN
        </div>
        <div
          style={{
            display: "flex",
            width: 120,
            height: 5,
            marginTop: 22,
            backgroundImage: NEON,
            borderRadius: 3,
          }}
        />

        <Meta label="Awarded as" value={copy.label} />
        <Meta label="Event date" value={data.eventDateLabel} />
        <Meta label="Certificate ID" value={data.id} />
      </div>

      {/* Neon seam between panel and body */}
      <div
        style={{
          width: 8,
          height: "100%",
          display: "flex",
          backgroundImage: `linear-gradient(180deg, ${CYAN}, ${VIOLET}, ${PINK})`,
        }}
      />

      {/* ── Certificate body ────────────────────────────────────── */}
      <div
        style={{
          flex: 1,
          height: "100%",
          display: "flex",
          flexDirection: "column",
          position: "relative",
          overflow: "hidden",
          padding: "130px 130px 110px 120px",
          color: INK,
        }}
      >
        <div style={{ position: "absolute", right: -360, bottom: -420, display: "flex" }}>
          <HexRings size={1100} rings={7} stroke={INK} opacity={0.045} />
        </div>
        <div
          style={{
            position: "absolute",
            top: 56,
            left: 56,
            right: 56,
            bottom: 56,
            display: "flex",
            border: "2px solid #e7e2d6",
            borderRadius: 6,
          }}
        />

        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          <div
            style={{
              display: "flex",
              width: 64,
              height: 6,
              backgroundImage: NEON,
              borderRadius: 3,
            }}
          />
          <div
            style={{
              display: "flex",
              fontSize: 26,
              fontWeight: 600,
              letterSpacing: 9,
              color: "#5b21b6",
            }}
          >
            {copy.kind.toUpperCase()}
          </div>
        </div>

        <div
          style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center" }}
        >
          <div style={{ display: "flex", fontSize: 34, color: MUTED }}>{copy.lead}</div>
          <div
            style={{
              display: "flex",
              marginTop: 14,
              fontFamily: "Playfair",
              fontWeight: 700,
              fontSize: nameFontSize(data.name),
              lineHeight: 1.08,
              letterSpacing: -1,
              maxWidth: 1150,
            }}
          >
            {data.name}
          </div>
          <div
            style={{
              display: "flex",
              width: 560,
              height: 5,
              marginTop: 34,
              backgroundImage: NEON,
              borderRadius: 3,
            }}
          />

          <div style={{ display: "flex", marginTop: 56, fontSize: 32, color: MUTED }}>
            {copy.body}
          </div>
          <div
            style={{
              display: "flex",
              marginTop: 14,
              fontSize: 52,
              fontWeight: 600,
              lineHeight: 1.22,
              maxWidth: 1120,
            }}
          >
            {data.eventTitle}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}>
          <div style={{ display: "flex", flexDirection: "column", width: 460 }}>
            <div style={{ display: "flex", fontSize: 34, fontWeight: 600 }}>
              Muhammad Ahsan Ayaz
            </div>
            <div style={{ display: "flex", height: 2, background: INK, marginTop: 14 }} />
            <div style={{ display: "flex", marginTop: 12, fontSize: 24, color: MUTED }}>
              Founder, Code with Ahsan
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
              <div
                style={{
                  display: "flex",
                  fontSize: 19,
                  letterSpacing: 4,
                  color: MUTED,
                  fontWeight: 600,
                }}
              >
                SCAN TO VERIFY
              </div>
              <div style={{ display: "flex", fontSize: 26, fontWeight: 600, marginTop: 8 }}>
                {verifyHost}
              </div>
              <div style={{ display: "flex", fontSize: 22, color: MUTED, marginTop: 4 }}>
                {data.id}
              </div>
            </div>
            <div
              style={{
                display: "flex",
                padding: 14,
                background: "#ffffff",
                border: "2px solid #e7e2d6",
                borderRadius: 16,
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- rendered by next/og, not the browser */}
              <img src={qr} width={150} height={150} alt="QR code to verify this certificate" />
            </div>
          </div>
        </div>
      </div>
    </div>,
    { ...CERTIFICATE_SIZE, fonts }
  );

  return Buffer.from(await image.arrayBuffer());
}
