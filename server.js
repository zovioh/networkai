const http = require("http");
const fs = require("fs");
const path = require("path");

loadEnvFile();

const PORT = Number(process.env.PORT || 3000);
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const PUBLIC_DIR = __dirname;

const CONTACT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "company", "role", "email", "phone", "website", "address"],
  properties: {
    name: { type: "string" },
    company: { type: "string" },
    role: { type: "string" },
    email: { type: "string" },
    phone: { type: "string" },
    website: { type: "string" },
    address: { type: "string" },
  },
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "POST" && req.url === "/api/clean-contact") {
      await handleCleanContact(req, res);
      return;
    }

    if (req.method === "POST" && req.url === "/api/generate-followup") {
      await handleGenerateFollowup(req, res);
      return;
    }

    if (req.method === "GET") {
      serveStatic(req, res);
      return;
    }

    sendJson(res, 405, { error: "Method not allowed." });
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Server error." });
  }
});

server.listen(PORT, () => {
  console.log(`NetworkAI running at http://localhost:${PORT}`);
});

async function handleCleanContact(req, res) {
  const { ocrText } = await readJsonBody(req);

  if (!ocrText || !ocrText.trim()) {
    sendJson(res, 400, { error: "OCR text is required." });
    return;
  }

  const prompt = `Extract structured contact details from this messy OCR text from a business card.

Rules:
- Do not guess.
- If a field is unclear, return an empty string.
- Fix obvious OCR spacing errors.
- Separate email and phone.
- Preserve normal capitalization for names and companies.
- Ignore placeholder text such as "your logo here", "your brand name here", "sample", or "template".
- If the OCR contains multiple possible names, choose only the clearest real person name.
- If the OCR contains multiple possible companies, choose only the clearest real company name.
- If the OCR text is too messy to identify a field confidently, leave that field empty.

OCR text:
${ocrText}`;

  const text = await callOpenAI({
    instructions: "You extract business-card contact details and return only JSON matching the schema.",
    input: prompt,
    text: {
      format: {
        type: "json_schema",
        name: "contact_details",
        strict: true,
        schema: CONTACT_SCHEMA,
      },
    },
    max_output_tokens: 500,
  });

  sendJson(res, 200, JSON.parse(text));
}

async function handleGenerateFollowup(req, res) {
  const { contact, conversationNotes, profileContext } = await readJsonBody(req);

  if (!contact || !contact.name) {
    sendJson(res, 400, { error: "Contact name is required before generating a follow-up." });
    return;
  }

  const prompt = `Write a warm, concise follow-up message.

Contact:
${JSON.stringify(contact, null, 2)}

Conversation notes:
${conversationNotes || ""}

Optional LinkedIn/profile context:
${profileContext || ""}

Requirements:
- Address the person by first name.
- Reference the conversation context naturally, without inventing details.
- Mention a potential referral or collaboration angle relevant to GTA real estate, mortgages, coaching, or local business when appropriate.
- Suggest a 15-minute call.
- Sign off as Harji.
- Keep it under 150 words.
- Professional but warm tone, not salesy.
- Return the message body only.`;

  const message = await callOpenAI({
    instructions: "You write concise professional networking follow-up messages.",
    input: prompt,
    max_output_tokens: 350,
  });

  sendJson(res, 200, { message });
}

async function callOpenAI(payload) {
  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    throw new Error("Missing OPENAI_API_KEY. Add it to NetworkAI/.env, then restart the server.");
  }

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      store: false,
      ...payload,
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error?.message || `OpenAI returned ${response.status}`);
  }

  return extractOutputText(data);
}

function extractOutputText(data) {
  if (data.output_text) {
    return data.output_text.trim();
  }

  const output = data.output || [];
  const textParts = [];

  for (const item of output) {
    for (const content of item.content || []) {
      if (content.type === "output_text" && content.text) {
        textParts.push(content.text);
      }
    }
  }

  const text = textParts.join("\n").trim();
  if (!text) {
    throw new Error("OpenAI response did not include text.");
  }

  return text;
}

function serveStatic(req, res) {
  const requestPath = decodeURIComponent(req.url.split("?")[0]);
  const relativePath = requestPath === "/" ? "index.html" : requestPath.slice(1);
  const filePath = path.resolve(PUBLIC_DIR, relativePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendText(res, 404, "Not found");
      return;
    }

    res.writeHead(200, { "Content-Type": getMimeType(filePath) });
    res.end(content);
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";

    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("Request body too large."));
        req.destroy();
      }
    });

    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Invalid JSON request body."));
      }
    });

    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, { "Content-Type": "text/plain" });
  res.end(text);
}

function getMimeType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
  };
  return types[extension] || "application/octet-stream";
}

function loadEnvFile() {
  const envPath = path.join(__dirname, ".env");

  if (!fs.existsSync(envPath)) {
    return;
  }

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const equalsIndex = trimmed.indexOf("=");
    if (equalsIndex === -1) continue;

    const key = trimmed.slice(0, equalsIndex).trim();
    let value = trimmed.slice(equalsIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}
