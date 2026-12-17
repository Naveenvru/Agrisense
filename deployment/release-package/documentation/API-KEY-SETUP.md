# API key and secret setup

The package contains only `Configuration\.env.example`. Setup copies it to `Configuration\.env` only when `.env` does not already exist, and never replaces an existing file.

1. Copy `Configuration\.env.example` to `Configuration\.env` if setup has not created it.
2. Open `.env` in Notepad.
3. Replace the PostgreSQL and MongoDB example passwords with unique passwords.
4. Replace `JWT_SECRET` and `AI_SERVICE_AUTH_TOKEN` with separate random strings of at least 32 characters.
5. To use Gemini, create a key at [Google AI Studio](https://aistudio.google.com/apikey) and put it in `GEMINI_API_KEY`.
6. Save `.env` and run setup again.

Keep `.env` private. Do not email it, add it to Git, or put it in an image. The local Ollama and BGE-M3 models work without a Gemini key. If Gemini is blank or unavailable, chat falls back to the local RAG/Ollama provider.
