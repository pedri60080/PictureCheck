# PictureCheck

Fotospel voor op je telefoon. De spelleider kiest een onderwerp; wie als eerste een foto ervan instuurt **met de eigen pink in beeld**, en genoeg duimpjes krijgt, wint en kiest het volgende onderwerp.

## Spelregels

- Besloten groep: iedereen met de link kan meedoen. Open groep: staat in de lijst, de spelleider geeft akkoord.
- Punten heten **Pinkies**. Wie als eerste 100 Pinkies heeft, wint het spel en krijgt een 🏆 achter de naam. Daarna begint iedereen weer op 0 en kiest de winnaar het eerste onderwerp. Komen er twee tegelijk over de 100, dan wint de hoogste stand, en bij gelijke stand de fotograaf.
- Nachtrust: tussen 23:00 en 7:00 staat de klok stil, in de tijdzone van de spelleider. Insturen en stemmen kan dan gewoon, meldingen wachten tot de ochtend. Alle uren hieronder zijn speeluren.
- Een onderwerp staat 16 speeluren open: precies een etmaal.
- Alleen de winnaar van een onderwerp krijgt Pinkies, op basis van het moment van insturen. Een moeilijk onderwerp staat langer open en levert meer op: 1, 2, 3 en 4 Pinkies in de eerste vier kwartieren, en daarna:

  | Na (uur) | 1 | 2 | 3 | 4 | 6 | 8 | 11 | 13 |
  |---|---|---|---|---|---|---|---|---|
  | Pinkies | 6 | 10 | 15 | 20 | 26 | 33 | 41 | 50 |

- Pokeren: bewaar je foto in de app en stuur hem later in voor meer Pinkies. Alleen jij ziet dat je pokert. Wint een ander eerder of vervalt het onderwerp, dan is je foto niets waard.
- De eerst ingestuurde foto wordt eerst beoordeeld. Na 2 uur beslist de meerderheid; bij een gelijke stand of zonder stemmen is de foto goedgekeurd. Zoveel stemmen zijn eerder al genoeg:

  | Spelers | 2 | 3-4 | 5 | 6-7 | 8 | 9 | 10-11 | 12 | 13 | 14-15 | 16 | 17 | 18-19 | 20 |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
  | Foto goed- of afkeuren | 1 | 1 | 2 | 2 | 2 | 3 | 3 | 3 | 4 | 4 | 4 | 5 | 5 | 5 |
  | Onderwerp afkeuren | 1 | 2 | 2 | 3 | 4 | 4 | 5 | 6 | 6 | 7 | 8 | 8 | 9 | 10 |

- Iedereen ziet altijd wie op een foto stemde en wat. Wie nog niet stemde, staat er niet bij. Wie een foto als fake meldde of een onderwerp afkeurde, zie je als je dat zelf ook deed, als maker, of na het oordeel. Verdwijnt er een speler uit de groep, dan tellen zijn stemmen niet meer mee en zijn er minder stemmen nodig, ook voor wat al loopt.
- Een afgekeurde foto kost 3 Pinkies. Per onderwerp heb je 3 pogingen; een fake telt ook als poging. Een score komt nooit onder 0.
- Afgekeurde en fake foto's blijven zichtbaar tot het volgende onderwerp, en daarna in de chat.
- Wie het onderwerp koos, speelt die ronde niet mee, maar krijgt de helft van de Pinkies (afgerond naar boven) als iemand het haalt. Haalt niemand het, dan kost dat de kiezer 10 Pinkies.
- Een foto van een plaatje of scherm telt niet. Spelers kunnen zo'n foto melden als fake, ook nog na de winst, tot het hele spel is gewonnen. Bij genoeg meldingen krijgt de maker strafpunten en vervallen de Pinkies van die foto. De straf is wat de foto waard was, met een minimum van 10 en een maximum van 25. Nodig: een derde van de andere spelers, minstens 2 (met één andere speler: 1).
- Spelers kunnen een onderwerp afkeuren in de eerste 8 uur, behalve wie het koos. Lukt dat, dan kost het de kiezer 3 Pinkies. Wie afkeurt kan 2 uur niets insturen, ook na het intrekken van de stem. Afkeuren kan niet zolang er een foto op een oordeel wacht.
- Is een onderwerp afgekeurd of door niemand gehaald, dan mag iedereen een nieuw onderwerp kiezen: de eerste wint. Dat mag ook als de winnaar na 1 uur nog niet heeft gekozen.
- De spelleider kan opnieuw beginnen: iedereen gaat naar 0, de bekers blijven.
- Je kunt een groep verlaten en later weer meedoen; je Pinkies blijven bewaard. De spelleider kan een ander aanwijzen als spelleider. Vertrekt hij zonder dat te doen, dan neemt de speler die het langst meedoet het over. Vertrekt de laatste speler, dan verdwijnt de groep.
- Spelers kunnen op elk onderwerp reageren, ook na afloop van de ronde. De chat loopt door over alle onderwerpen, met een kaart per onderwerp. De schrijver en de spelleider kunnen een reactie verwijderen.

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

Nederlands (standaard), Brits Engels, Duits, Frans, Spaans en Roemeens. Elke speler kiest zelf met de vlag in de kopbalk; de keuze blijft op het toestel bewaard. Alleen teksten van de app worden vertaald, nooit onderwerpen, namen of reacties van spelers.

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

## Accounts (optioneel)

Spelen kan zonder account. Wie zijn groepen en Pinkies wil bewaren of op een ander toestel wil verder spelen, vult een e-mailadres in en krijgt een code van 6 cijfers. Er is geen wachtwoord. De code werkt 10 minuten, een keer, en alleen op het toestel waar hij is aangevraagd. Andere spelers zien het adres niet. Een account verwijderen wist het adres en de naam.

De server verstuurt de mail via SMTP met TLS. Zonder `SMTP_USER` en `SMTP_PASS` is inloggen niet zichtbaar en blijft de herstellink in gebruik.

| Variabele | Betekenis |
|---|---|
| `SMTP_HOST` | mailserver, bijvoorbeeld `smtp.resend.com` |
| `SMTP_PORT` | standaard `465` (TLS) |
| `SMTP_USER` | gebruikersnaam, bij Resend `resend` |
| `SMTP_PASS` | wachtwoord, bij Resend een API-sleutel |
| `MAIL_FROM` | afzender, op een domein dat bij de mailserver is goedgekeurd; standaard gelijk aan `SMTP_USER` |

Dit werkt alleen met de Docker-versie, nog niet op Cloudflare Workers.

## Lokaal

    npm install
    npm run dev    # http://localhost:8787
    npm test
    ./start.sh     # Docker-versie zonder Docker, http://localhost:4308

## Misbruikbeperking

Turnstile bij het aanmaken van een groep, 3 nieuwe groepen per IP-adres per dag (200 in totaal), 30 spelers per groep, 200 reacties per speler per dag, 10 inlogcodes per e-mailadres en 20 per IP-adres per dag (90 in totaal), 5 pogingen per code, foto's tot 800 kB, groepen met één speler na 48 uur zonder activiteit weg, foto's na 30 dagen gewist.

## Bekende grenzen

- De app biedt standaard alleen live camerabeeld, maar een handige speler kan dat omzeilen (virtuele camera, rechtstreeks uploaden, een scherm fotograferen). De groep is de controle.
- Er is geen moderatie op groepsnamen in de openbare lijst.
- Op een iPhone werken meldingen alleen vanaf het beginscherm; log daar in met je account (of gebruik de herstellink) om dezelfde speler te blijven.
