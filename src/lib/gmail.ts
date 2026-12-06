// Gmail API sender without Node-only dependencies (runs on Cloudflare Workers and Node).
// Replaces googleapis + nodemailer: OAuth refresh-token exchange and a small MIME builder.

export interface MailAttachment {
  filename: string;
  content: string;
  contentType: string;
}

export interface MailOptions {
  from: string; // plain address
  fromName?: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
  attachments?: MailAttachment[];
}

const encoder = new TextEncoder();

function base64(input: string): string {
  const bytes = encoder.encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function wrap76(b64: string): string {
  return b64.replace(/(.{76})/g, "$1\r\n").replace(/\r\n$/, "");
}

// RFC 2047 encoded-word for header values that are not plain ASCII.
function encodeWord(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ");
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  // Split by code point so that no encoded-word exceeds 75 characters.
  const words: string[] = [];
  let chunk = "";
  for (const ch of clean) {
    if (encoder.encode(chunk + ch).length > 39) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${base64(w)}?=`).join("\r\n ");
}

function quoteName(name: string): string {
  const clean = name.replace(/[\r\n]+/g, " ");
  if (/^[\x20-\x7e]*$/.test(clean)) return `"${clean.replace(/(["\\])/g, "\\$1")}"`;
  return encodeWord(clean);
}

// Header injection guard for values that come from a form.
function addr(value: string): string {
  return value.replace(/[\r\n<>]+/g, "").trim();
}

function part(contentType: string, body: string, extraHeaders: string[] = []): string {
  return [
    `Content-Type: ${contentType}`,
    "Content-Transfer-Encoding: base64",
    ...extraHeaders,
    "",
    wrap76(base64(body)),
  ].join("\r\n");
}

export function buildMime(opts: MailOptions): string {
  const id = crypto.randomUUID().replace(/-/g, "");
  const altBoundary = `alt_${id}`;
  const mixedBoundary = `mixed_${id}`;
  const domain = addr(opts.from).split("@")[1] || "localhost";

  const alternative = [
    `--${altBoundary}`,
    part("text/plain; charset=utf-8", opts.text),
    `--${altBoundary}`,
    part("text/html; charset=utf-8", opts.html),
    `--${altBoundary}--`,
  ].join("\r\n");

  const headers = [
    `From: ${opts.fromName ? `${quoteName(opts.fromName)} ` : ""}<${addr(opts.from)}>`,
    `To: ${addr(opts.to)}`,
    ...(opts.replyTo ? [`Reply-To: ${addr(opts.replyTo)}`] : []),
    `Subject: ${encodeWord(opts.subject)}`,
    `Message-ID: <${id}@${domain}>`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
  ];

  const attachments = opts.attachments ?? [];
  if (attachments.length === 0) {
    return [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      "",
      alternative,
      "",
    ].join("\r\n");
  }

  const body = [
    `--${mixedBoundary}`,
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    "",
    alternative,
    ...attachments.flatMap((a) => {
      const safe = a.filename.replace(/[\r\n"\\]+/g, "_");
      const ascii = /^[\x20-\x7e]*$/.test(safe);
      const nameParam = ascii ? `name="${safe}"` : `name="${encodeWord(safe)}"`;
      const fileParam = ascii
        ? `filename="${safe}"`
        : `filename*=UTF-8''${encodeURIComponent(safe)}`;
      return [
        `--${mixedBoundary}`,
        part(`${a.contentType}; charset=utf-8; ${nameParam}`, a.content, [
          `Content-Disposition: attachment; ${fileParam}`,
        ]),
      ];
    }),
    `--${mixedBoundary}--`,
  ].join("\r\n");

  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
    "",
    body,
    "",
  ].join("\r\n");
}

export interface GmailCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

async function accessToken(creds: GmailCredentials): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const json = (await res.json()) as { access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !json.access_token) {
    throw new Error(`Gmail OAuth failed: ${json.error_description || json.error || res.status}`);
  }
  return json.access_token;
}

export async function sendGmail(creds: GmailCredentials, opts: MailOptions): Promise<{ id: string }> {
  const token = await accessToken(creds);
  const raw = base64(buildMime(opts)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw }),
  });
  const json = (await res.json()) as { id?: string; error?: { message?: string } };
  if (!res.ok || !json.id) {
    throw new Error(json.error?.message || `Gmail send failed (${res.status})`);
  }
  return { id: json.id };
}
