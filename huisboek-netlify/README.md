# Huisboek (Netlify-versie)

Onderhoud in en om het huis bijhouden: ruimtes, terugkerende taken, wie wat wanneer deed, instructies en een logboek.

Deze versie draait volledig op Netlify:

- `public/`: de app zelf (HTML, CSS, JavaScript, lettertype)
- `netlify/functions/api.mjs`: de server, als Netlify Function op `/api/*`
- `netlify/lib/core.mjs`: alle logica (planning, accounts, logboek)
- Gegevens staan in **Netlify Blobs**, in de regio Frankfurt (eu-central-1)

Er is geen database om te beheren en geen server om bij te houden.

## Installeren

Netlify Functions met afhankelijkheden werken niet via slepen-en-neerzetten (Netlify Drop). Gebruik GitHub of de Netlify CLI.

### Optie A: via GitHub (aanbevolen)

1. Maak een (privé) repository op GitHub en zet de inhoud van deze map erin.
2. Kies in Netlify **Add new project > Import an existing project** en selecteer de repository. Netlify leest `netlify.toml`, dus je hoeft geen instellingen in te vullen.
3. Ga **voordat je de site voor het eerst opent** naar **Project configuration > Environment variables** en voeg toe:

   | Naam | Waarde |
   |------|--------|
   | `HUISBOEK_USERS` | `menno:Menno:WACHTWOORD;mijke:Mijke:WACHTWOORD;nori:Nori:WACHTWOORD` |

   Vervang WACHTWOORD door de echte wachtwoorden (minimaal 8 tekens). Laat je een wachtwoord leeg (`nori:Nori:`), dan kan die persoon wel taken krijgen maar niet inloggen. Vink **Contains secret values** aan.
4. Start een nieuwe deploy (**Deploys > Trigger deploy**) zodat de variabele actief is.
5. Open de site en log in.

### Optie B: via de Netlify CLI

```bash
npm install
npx netlify-cli login
npx netlify-cli init            # maakt een nieuw project aan
npx netlify-cli env:set HUISBOEK_USERS "menno:Menno:WACHTWOORD;mijke:Mijke:WACHTWOORD;nori:Nori:WACHTWOORD" --secret
npx netlify-cli deploy --prod
```

### Na de eerste keer inloggen

De accounts worden aangemaakt bij het allereerste verzoek. Daarna doet `HUISBOEK_USERS` niets meer. **Verwijder de variabele** dan in Netlify, zodat de wachtwoorden daar niet blijven staan. Accounts beheer je voortaan in de app via **Accounts beheren**: huisgenoten toevoegen, wachtwoorden wijzigen of een login uitzetten.

## Eigen domein

Onder **Domain management** kun je een eigen (sub)domein koppelen, bijvoorbeeld `huisboek.jouwdomein.nl`. Netlify regelt het HTTPS-certificaat automatisch.

## Back-up

- In de app: **Back-up downloaden** geeft een JSON-bestand met alle ruimtes, taken en registraties (zonder wachtwoorden).
- In Netlify: **Data & Storage > Blobs**, store `huisboek`, sleutel `state`. Dat is het volledige gegevensbestand, inclusief versleutelde wachtwoorden en de sessiesleutel. Behandel het als vertrouwelijk.

## Beveiliging

De app staat op internet, dus iedereen kan het inlogscherm bereiken.

- Wachtwoorden worden gehasht opgeslagen (scrypt).
- Sessies zitten in een ondertekende cookie (HttpOnly, Secure, SameSite=Lax) die 30 dagen geldig is. Een wachtwoordwijziging maakt oude sessies ongeldig.
- Na 8 mislukte inlogpogingen binnen 10 minuten wordt dat IP-adres tijdelijk geblokkeerd.
- Wijzigende verzoeken vereisen een eigen header, als bescherming tegen cross-site requests.
- Strikte Content Security Policy, geen externe scripts of lettertypes, en zoekmachines worden geweerd (`noindex`).

Gebruik daarom sterke wachtwoorden: een kort wachtwoord is op een openbaar adres het zwakke punt. Op betaalde Netlify-abonnementen kun je de hele site daarnaast achter een extra wachtwoord zetten (**Visitor access**).

## Hoe de gegevens worden opgeslagen

Alle gegevens staan in één JSON-document. Voor een huishouden blijft dat klein. Elke wijziging wordt alleen opgeslagen als niemand anders het document intussen heeft aangepast (via de ETag van Netlify Blobs). Bij een botsing wordt het verzoek automatisch opnieuw uitgevoerd op de nieuwste versie, zodat er niets verloren gaat als twee mensen tegelijk iets wijzigen.

Netlify raadt voor zware of transactionele toepassingen een echte database aan (Netlify Database). Voor drie gebruikers is dat niet nodig.

## Lokaal testen

```bash
npm install
npm test
```

`npm test` start een lokale server met een opslag in het geheugen en controleert onder meer inloggen, planning, seizoensmaanden, accounts, gelijktijdige wijzigingen en de inlogblokkade.

Wil je de app lokaal in je browser gebruiken:

```bash
HUISBOEK_USERS="menno:Menno:testtest" node test/server.mjs 8888
```

en open `http://localhost:8888`.
