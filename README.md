# PictureCheck

Fotospel voor op je telefoon. De spelleider kiest een woord; wie als eerste een foto ervan instuurt **met de eigen pink in beeld**, en genoeg duimpjes krijgt, wint en kiest het volgende woord.

## Spelregels

- Besloten groep: iedereen met de link kan meedoen. Open groep: staat in de lijst, de spelleider geeft akkoord.
- Alleen de winnaar van een woord krijgt punten, op basis van het moment van insturen. Een moeilijk woord staat langer open en levert meer op: 1, 2, 3 en 4 punten in de eerste vier kwartieren, en daarna:

  | Na (uur) | 1 | 2 | 4 | 6 | 9 | 12 | 16 | 20 |
  |---|---|---|---|---|---|---|---|---|
  | Punten | 6 | 10 | 15 | 20 | 26 | 33 | 41 | 50 |

- Pokeren: bewaar je foto in de app en stuur hem later in voor meer punten. Alleen jij ziet dat je pokert. Wint een ander eerder of vervalt het woord, dan is je foto niets waard.
- De eerst ingestuurde foto wordt eerst beoordeeld. 2 duimpjes omhoog is genoeg (bij 2 of 3 spelers: 1). Na 2 uur beslist de meerderheid; zonder stemmen is de foto goedgekeurd. Wie zelf heeft gestemd, en de maker, kan zien wie wat stemde. Na het oordeel kan iedereen dat. Dit geldt ook voor fake-meldingen en het afkeuren van een woord. Verdwijnt er een speler uit de groep, dan tellen zijn stemmen niet meer mee en zijn er minder stemmen nodig, ook voor wat al loopt.
- Afgekeurde en fake foto's blijven zichtbaar tot het volgende woord.
- Wie het woord koos, speelt die ronde niet mee, maar krijgt de helft van de punten (afgerond naar boven) als iemand het haalt. Vervalt het woord omdat het te moeilijk was, dan kost dat de kiezer 10 punten.
- Is een foto nep (bijvoorbeeld een foto van een scherm), dan kunnen spelers hem melden als fake, ook nog na de winst. Bij genoeg meldingen krijgt de maker strafpunten en vervallen de punten van die foto. De straf is wat de foto waard was, met een minimum van 10 en een maximum van 25. Een score komt nooit onder 0. Nodig: een derde van de andere spelers, minstens 2 (met één andere speler: 1).
- Je kunt een groep verlaten en later weer meedoen; je punten blijven bewaard. De spelleider kan een ander aanwijzen als spelleider. Vertrekt hij zonder dat te doen, dan neemt de speler die het langst meedoet het over. Vertrekt de laatste speler, dan verdwijnt de groep.
- Spelers kunnen op elk woord reageren, ook na afloop van de ronde. De chat loopt door over alle woorden, met een kaart per woord. De schrijver en de spelleider kunnen een reactie verwijderen.
- Spelers kunnen een woord afkeuren, behalve wie het koos. Nodig: evenveel stemmen als bij een fake. Het woord vervalt dan zonder punten of straf, ook voor wie pokert. Daarna mag iedereen een nieuw woord kiezen: de eerste wint. Afkeuren kan niet zolang er een foto op een oordeel wacht.
- Zonder foto binnen 24 uur vervalt het woord en kiest de spelleider een nieuw woord.
- Kiest de winnaar binnen 8 uur geen nieuw woord, dan mag de spelleider het ook doen.

De getallen staan in `src/rules.js`.

## Online zetten op Cloudflare

1. Zet R2 aan in het Cloudflare-dashboard (vraagt een betaalmethode, ook voor het gratis tegoed).
2. Ga naar **Workers & Pages → Create → Import a repository** en kies deze repo. Houd de naam `picturecheck` en het deploycommando `npx wrangler deploy`. De database en fotobucket worden automatisch aangemaakt.
3. Maak onder **Turnstile** een widget voor het adres van de app. Voeg bij de Worker onder **Settings → Variables and Secrets** toe, als *Secret*:
   - `TURNSTILE_SITE_KEY`
   - `TURNSTILE_SECRET`
   - `PUSH_CONTACT`: `mailto:jouw@adres.nl` (nodig voor meldingen)

Zonder de Turnstile-waarden werkt de app, maar staat de botcontrole **uit**.

## Feature flag: camera verplicht

Standaard kan een speler alleen een foto insturen via de camera in de app. Met de variabele `CAMERA_REQUIRED=false` verschijnt ook de knop **Kies een foto** voor een bestaande foto. Dat is bedoeld voor de testfase.

## Talen

Nederlands (standaard), Engels, Duits, Frans en Spaans. Elke speler kiest zelf met de vlag in de kopbalk; de keuze blijft op het toestel bewaard. Alleen teksten van de app worden vertaald, nooit woorden, namen of reacties van spelers.

- `public/lang-<taal>.js`: schermteksten.
- `src/lang/<taal>.js`: foutmeldingen en pushberichten. Een pushbericht komt in de taal van de ontvanger.

Een tekst toevoegen doe je in alle vijf de talen; `npm test` controleert dat.

## Vindbaar in zoekmachines

De voorpagina mag in zoekmachines, in het Nederlands. Groepen hebben geen eigen adres dat een zoekmachine ziet (alles achter `#` valt weg) en foto's zijn alleen voor leden. `robots.txt` sluit de lijst met open groepen uit.

Zet bij de Docker-versie `PUBLIC_URL=https://jouw.adres` voor het vaste adres en het plaatje bij gedeelde links.

## Draaien met Docker

    docker build -f docker/Dockerfile -t picturecheck .
    docker run -p 8080:8080 -v ./data:/data picturecheck

`server/` vervangt de Cloudflare-diensten: SQLite in plaats van D1, bestanden in plaats van R2 en een timer in plaats van de cron. Alles staat in `/data`. De spelcode in `src/` is voor beide gelijk. De instellingen hierboven zijn hier omgevingsvariabelen.

Camera, meldingen en installeren werken alleen via **https** (of `localhost`). Zet er dus een proxy met een certificaat voor.

## Lokaal

    npm install
    npm run dev    # http://localhost:8787
    npm test
    ./start.sh     # Docker-versie zonder Docker, http://localhost:4308

## Misbruikbeperking

Turnstile bij het aanmaken van een groep, 3 nieuwe groepen per IP-adres per dag (200 in totaal), 30 spelers per groep, 200 reacties per speler per dag, foto's tot 800 kB, groepen met één speler na 48 uur zonder activiteit weg, foto's na 30 dagen gewist.

## Bekende grenzen

- De app biedt standaard alleen live camerabeeld, maar een handige speler kan dat omzeilen (virtuele camera, rechtstreeks uploaden, een scherm fotograferen). De groep is de controle.
- Er is geen moderatie op groepsnamen in de openbare lijst.
- Op een iPhone werken meldingen alleen vanaf het beginscherm; gebruik de herstellink om daar dezelfde speler te blijven.
