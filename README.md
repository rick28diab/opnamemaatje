# OpnameMaatje

Eigen iOS-app die je Boya OS-opnames ophaalt en door je eigen AI laat verwerken. Niet verbonden aan Boya.

- Verbindt met de officiële, alleen-lezen Boya-koppeling (`mcp.boyaos.com`) via OAuth.
- Haalt audio, tekst en samenvatting op zodra je de app opent. Er is bewust geen synchronisatie op de achtergrond, omdat Boya's voorwaarden continu draaiende programma's uitsluiten.
- De Boya OS-app blijft nodig om opnames van de recorder naar je Boya-account te sturen.

## Naar TestFlight

1. Maak in App Store Connect een app met bundle-ID `nl.readvanes.opnamemaatje`.
2. Zet bij GitHub onder Settings > Secrets and variables > Actions:
   `ASC_KEY_ID`, `ASC_ISSUER_ID` en `ASC_API_KEY_BASE64` (het .p8-bestand als base64). De sleutel heeft de rol Admin nodig om te ondertekenen.
3. Start de workflow **TestFlight**, of push naar `main`.

## Eigen AI-server

De app stuurt een `POST` met `Authorization: Bearer <sleutel>` en `{ id, title, recordedAt, transcript }`.
Je server antwoordt met `{ "summary": "", "tasks": [], "events": [{ "title": "", "when": "" }], "notes": [] }`.

## Controleren

`npm ci && npm run typecheck && npm test`
