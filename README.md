# Antigravity Open (OpenHands + OpenRouter)

Et rent, Antigravity-inspirert grensesnitt som kjører lokalt på maskinen din – uten Google-poengsluk og med full frihet til å bruke **OpenRouter** (DeepSeek, Claude, GPT-4o, Gemini osv.) og **OpenHands** som motor.

## Kom i gang

### 1. Start appen (UI + lokal bridge)
```powershell
npm run dev
```
Åpne deretter **http://localhost:5173** i nettleseren din.

1. Klikk **Settings** nederst til venstre.
2. Lim inn din **OpenRouter API-nøkkel** (`sk-or-v1-...`).
3. Velg **OpenRouter Direct** øverst for å bruke agenten (med lokale fil- og terminalverktøy) med én gang.

### 2. Koble på OpenHands-motoren (Docker)
Når **Docker Desktop** er installert og kjører:
```powershell
npm run start:openhands
```
Statusprikken nederst til venstre i appen blir da grønn (**OpenHands Tilkoblet**), og du kan bytte bryteren øverst til **OpenHands**.
