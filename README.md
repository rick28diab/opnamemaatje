# OpnameMaatje

Eigen iOS-app die je Boya OS-opnames ophaalt en door je eigen AI laat verwerken. Niet verbonden aan Boya.

- Verbindt met de officiële, alleen-lezen Boya-koppeling (`mcp.boyaos.com`) via OAuth.  Inloggen loopt via Safari, omdat Boya's Google- en Apple-knoppen een pop-up gebruiken.
- Haalt de audio op, schrijft die op de iPhone zelf uit (iOS 26, gratis) en stelt taken en afspraken voor die jij goedkeurt. Synchroniseert zodra je de app opent. Er is bewust geen synchronisatie op de achtergrond, omdat Boya's voorwaarden continu draaiende programma's uitsluiten.
- De Boya OS-app blijft nodig om opnames van de recorder naar je Boya-account te sturen.

## Naar TestFlight

1. Maak in App Store Connect een app met bundle-ID `nl.readvanes.opnamemaatje`.
2. Zet bij GitHub onder Settings > Secrets and variables > Actions de secret `ASC_API_KEY`:
   de volledige tekst van `AuthKey_F254BT42SN.p8`. Gebruik je een andere sleutel, pas dan ook `ASC_KEY_ID` in de workflow aan. De sleutel heeft de rol Admin nodig.
3. Start de workflow **TestFlight**, of push naar `main`.

## Eigen AI-server

De app stuurt een `POST` met `Authorization: Bearer <sleutel>` en `{ id, title, recordedAt, transcript }`.
Je server antwoordt met `{ "summary": "", "tasks": [{ "title": "", "date": "JJJJ-MM-DD", "time": "UU:MM" }], "events": [zelfde vorm], "notes": [] }`.

## Controleren

`npm ci && npm run typecheck && npm test`
