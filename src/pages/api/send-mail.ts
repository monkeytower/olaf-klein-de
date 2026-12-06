import type { APIRoute } from "astro";
import { sendGmail } from "../../lib/gmail";

// Force server-side functionality
export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
  // On Cloudflare the project's secrets arrive as bindings; fall back to build/process env elsewhere.
  const bindings = ((locals as any).runtime?.env ?? {}) as Record<string, string | undefined>;
  const env = (...names: string[]): string | undefined => {
    for (const name of names) {
      const value = bindings[name] || (import.meta.env as Record<string, string | undefined>)[name] || (typeof process !== "undefined" ? process.env?.[name] : undefined);
      if (value) return value;
    }
    return undefined;
  };

  const data = await request.formData();

  // 1. Invisible Honeypot Security
  const botField = data.get("bot-field");
  if (botField) {
    // Silently success for bots (Shadowban)
    return new Response(
      JSON.stringify({ message: "Message sent successfully." }),
      { status: 200 }
    );
  }

  const name = data.get("name") as string;
  const email = data.get("email") as string;
  const message = data.get("message") as string;

  if (!name || !email || !message) {
    return new Response("All fields are required.", { status: 400 });
  }

  try {
    const clientId = env("GMAIL_CLIENT_ID", "GOOGLE_CLIENT_ID");
    const clientSecret = env("GMAIL_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET");
    const refreshToken = env("GMAIL_REFRESH_TOKEN", "GOOGLE_REFRESH_TOKEN");
    const user = env("GMAIL_USER", "EMAIL_USER");
    const to = env("EMAIL_TO") || user;

    if (!clientId || !clientSecret || !refreshToken || !user || !to) {
      console.error("Missing Environment Variables for Email Service");
      return new Response(
        JSON.stringify({ 
          success: false, 
          message: "Server Configuration Error: Missing environment variables.",
          timestamp: new Date().toISOString()
        }), 
        { 
          status: 500,
          headers: { "Content-Type": "application/json" }
        }
      );
    }

    // 1.5. Validate Cloudflare Turnstile
    const turnstileToken = data.get("cf-turnstile-response") as string;
    const turnstileSecret = env("TURNSTILE_SECRET_KEY");

    if (turnstileSecret && turnstileToken) {
      const turnstileVerify = await fetch(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            secret: turnstileSecret,
            response: turnstileToken,
          }),
        }
      );

      const turnstileResult = await turnstileVerify.json();
      if (!turnstileResult.success) {
        return new Response("Human verification failed. Please try again.", {
          status: 400,
        });
      }
    } else if (turnstileSecret && !turnstileToken) {
      return new Response("Human verification missing. Please try again.", {
        status: 400,
      });
    }

    // 2. Build the MIME message and send it via the Gmail API
    const result = await sendGmail(
      { clientId, clientSecret, refreshToken },
      {
        from: user,
        fromName: name,
        to,
        replyTo: email,
        subject: `New Message from ${name} (Olaf Klein Website)`,
        text: `From: ${name} (${email})\n\n${message}`,
        html: `
        <div style="font-family: sans-serif; color: #333;">
          <h2>New Message from Website</h2>
          <p><strong>Name:</strong> ${name}</p>
          <p><strong>Email:</strong> ${email}</p>
          <hr/>
          <p>${message.replace(/\n/g, "<br/>")}</p>
        </div>
      `,
      }
    );

    // 5. Success
    return new Response(
      JSON.stringify({
        success: true,
        message: "Message sent successfully!",
        id: result.id,
        timestamp: new Date().toISOString(),
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }
    );
  } catch (error: any) {
    console.error("Email Send Error:", error);
    return new Response(
      JSON.stringify({
        success: false,
        message:
          error.message || "Failed to send email. Please try again later.",
        timestamp: new Date().toISOString(),
      }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
};
