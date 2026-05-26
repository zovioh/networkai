# NetworkAI

NetworkAI turns a business card scan into a clean contact record and a warm follow-up message.

## What this version does

- Upload a business card image.
- Rotate the image if needed.
- Run browser OCR with Tesseract.js.
- Clean messy OCR text into structured fields with OpenAI.
- Generate a personalized follow-up message with OpenAI.
- Add the contact to a simple dashboard.

## One-time setup

1. Open this folder:
   `C:\Users\harji\Documents\Open ai x outskill x zovioh\NetworkAI`
2. Copy `.env.example`.
3. Rename the copy to `.env`.
4. Open `.env`.
5. Replace `sk-your-key-here` with your real OpenAI API key.

Your `.env` should look like this:

```text
OPENAI_API_KEY=sk-your-real-key-here
OPENAI_MODEL=gpt-4o-mini
PORT=3000
```

Do not paste your API key into `index.html` or `script.js`.

## How to start the app

Open PowerShell in the `NetworkAI` folder and run:

```powershell
npm start
```

Then open:

```text
http://localhost:3000
```

## What to test

1. Click `Upload business card`.
2. Choose a clear business card photo.
3. If the card is sideways, click `Rotate left` or `Rotate right`.
4. Click `Read card with OCR`.
5. Wait while the app tries a few OCR modes.
6. Click `Clean fields with AI`.
7. Review and fix the contact fields if needed.
8. Add conversation notes.
9. Click `Generate follow-up`.
10. Check the generated message and dashboard row.

## OCR tips

- Keep the card straight.
- Make sure text is horizontal.
- Use bright lighting.
- Avoid shadows.
- Crop close to the business card if possible.
- If the card is far away in the photo, OCR will perform worse.
- QR codes can confuse OCR.

## Demo flow

Business card photo -> OCR text -> AI-cleaned contact details -> conversation notes -> AI follow-up -> dashboard
