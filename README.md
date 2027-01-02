# PictureCheck

Fotospel voor op je telefoon. De spelleider kiest een onderwerp; wie als eerste een foto instuurt **met de eigen pink in beeld**, en voldoende goedkeuring krijgt, wint en kiest het volgende onderwerp.

## Spelregels

- Besloten groep: iedereen met de link kan meedoen. Open groep: staat in de lijst, de spelleider geeft akkoord.
- Punten heten **Pinkies**. Wie als eerste 100 Pinkies heeft, wint het spel en krijgt een 🏆 achter de naam. Daarna begint iedereen weer op 0 en bepaalt de winnaar het eerste onderwerp. Als twee spelers gelijktijdig 100 Pinkies behalen, wint de speler met de hoogste stand, en bij gelijke stand de maker van de foto die net is goedgekeurd.
- Nachtrust: tussen 23:00 en 7:00 staat de speeltijd stil, in de tijdzone van de spelleider. Insturen en stemmen kan dan gewoon, meldingen wachten tot de ochtend. Alle uren hieronder zijn speeluren.
- Een onderwerp staat 16 speeluren open: precies een etmaal.
- Alleen de winnaar van een onderwerp krijgt Pinkies, op basis van het moment van insturen. Een moeilijk onderwerp staat langer open en levert meer op: 1, 2, 3 en 4 Pinkies in de eerste vier kwartieren, en daarna:

  | Na (uur) | 1 | 2 | 3 | 4 | 6 | 8 | 11 | 13 |
  |---|---|---|---|---|---|---|---|---|
  | Pinkies | 6 | 10 | 15 | 20 | 26 | 33 | 41 | 50 |

- Wachten: bewaar je foto in de app en stuur hem later in voor meer Pinkies. Alleen jij ziet dat je wacht. Wint een ander eerder of vervalt het onderwerp, dan is je foto niets waard.
- De eerst ingestuurde foto wordt eerst beoordeeld. Na 2 uur beslist de meerderheid; bij een gelijke stand of zonder stemmen is de foto goedgekeurd. Zoveel stemmen zijn eerder al genoeg:

  | Spelers | 2 | 3-4 | 5 | 6-7 | 8 | 9 | 10-11 | 12 | 13 | 14-15 | 16 | 17 | 18-19 | 20 |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
  | Foto goed- of afkeuren | 1 | 1 | 2 | 2 | 2 | 3 | 3 | 3 | 4 | 4 | 4 | 5 | 5 | 5 |
  | Onderwerp afkeuren | 1 | 2 | 2 | 3 | 4 | 4 | 5 | 6 | 6 | 7 | 8 | 8 | 9 | 10 |

- Iedereen ziet altijd wie op een foto stemde en wat. Wie nog niet stemde, staat er niet bij. Wie een foto als fake meldde of een onderwerp afkeurde, zie je als je dat zelf ook deed, als maker, of na het oordeel. Verdwijnt er een speler uit de groep, dan tellen zijn stemmen niet meer mee en zijn er minder stemmen nodig, ook voor wat al loopt.
- Wie 24 uur niet in de groep keek, is inactief: dat staat in de ranking, en hij telt niet mee voor het aantal stemmen dat nodig is. Kijkt hij weer, dan telt hij meteen weer mee. Stemmen die hij al gaf, blijven gelden.
- Een afgekeurde foto kost 3 Pinkies. Per onderwerp heb je 3 pogingen; een fake telt ook als poging. Een score komt nooit onder 0.
- Afgekeurde en fake foto's blijven zichtbaar tot het volgende onderwerp, en daarna in de chat.
- Wie het onderwerp koos, speelt die ronde niet mee, maar krijgt de helft van de Pinkies (afgerond naar boven) als iemand het haalt. Haalt niemand het, dan kost dat de kiezer 10 Pinkies.
- Een foto van een plaatje of scherm telt niet. Spelers kunnen zo'n foto melden als fake, ook nog na de winst, tot het hele spel is gewonnen. Bij genoeg meldingen krijgt de maker strafpunten en vervallen de Pinkies van die foto. De straf is wat de foto waard was, met een minimum van 10 en een maximum van 25. Nodig: een derde van de andere spelers, minstens 2 (met één andere speler: 1).
- Spelers kunnen een onderwerp afkeuren in de eerste 8 uur, behalve wie het koos. Lukt dat, dan kost het de kiezer 3 Pinkies. Wie afkeurt kan 2 uur niets insturen, ook na het intrekken van de stem. Afkeuren kan niet zolang er een foto op een oordeel wacht.
- Is een onderwerp afgekeurd of door niemand gehaald, dan mag iedereen een nieuw onderwerp kiezen: de eerste wint. Dat mag ook als de winnaar na 1 uur nog niet heeft gekozen.
- De spelleider kan opnieuw beginnen: iedereen gaat naar 0, de bekers blijven.
- Je kunt een groep verlaten en later weer meedoen; je Pinkies blijven bewaard. De spelleider kan een ander aanwijzen als spelleider. Vertrekt hij zonder dat te doen, dan neemt de speler die het langst meedoet het over. Vertrekt de laatste speler, dan verdwijnt de groep.
- Spelers kunnen op elk onderwerp reageren, ook na afloop van de ronde. De chat loopt door over alle onderwerpen, met een kaart per onderwerp. De schrijver en de spelleider kunnen een reactie verwijderen.

De getallen staan in `backend/src/PictureCheck.Domain/Rules.cs`.

## Opbouw

- `frontend/picturecheck-web`: de schermen, in Angular.
- `backend/src`: de server, in .NET. `Domain` bevat de spelregels en de speelklok, `Application` het spel zelf en de database (SQLite), `Infrastructure` foto's, mail en pushberichten, en `Api` de HTTP-kant.
- `test`: een heel spel en het inloggen, gespeeld tegen de gebouwde server.

## Draaien met Docker

    docker build -f docker/Dockerfile -t picturecheck .
    docker run -p 8080:8080 -v ./data:/data picturecheck

Database en foto's staan in `/data`. Camera, meldingen en installeren werken alleen via **https** (of `localhost`). Zet er dus een proxy met een certificaat voor.

| Variabele | Betekenis |
|---|---|
| `PUBLIC_URL` | `https://jouw.adres`, voor zoekmachines en het plaatje bij gedeelde links |
| `CAMERA_REQUIRED` | `false` laat ook bestaande foto's toe, zie hieronder |
| `PUSH_CONTACT` | `mailto:jouw@adres.nl`, nodig voor meldingen |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` | botcontrole van Cloudflare bij een nieuwe groep; zonder deze waarden staat die uit |
| `SMTP_…`, `MAIL_FROM` | mail voor het inloggen, zie Accounts |

## Feature flag: camera verplicht

Standaard kan een speler alleen een foto insturen via de camera in de app. Met de variabele `CAMERA_REQUIRED=false` verschijnt ook de knop **Kies een foto** voor een bestaande foto. Dat is bedoeld voor de testfase.

## Talen

Nederlands (standaard), Brits Engels, Duits, Frans, Spaans en Roemeens. Elke speler kiest zelf met de vlag in de kopbalk; de keuze blijft op het toestel bewaard. Wie is ingelogd, kiest de taal in het gebruikersmenu. Alleen teksten van de app worden vertaald, nooit onderwerpen, namen of reacties van spelers.

- `frontend/picturecheck-web/src/app/i18n/<taal>.json`: schermteksten.
- `backend/src/PictureCheck.Application/Texts/<taal>.json`: foutmeldingen en pushberichten. Een pushbericht komt in de taal van de ontvanger.

Een tekst toevoegen doe je in alle zes de talen; de tests controleren dat.

## Vindbaar in zoekmachines

De voorpagina mag in zoekmachines, in het Nederlands. Groepen hebben geen eigen adres dat een zoekmachine ziet (alles achter `#` valt weg) en foto's zijn alleen voor leden. `robots.txt` sluit de lijst met open groepen uit.

## Uitnodigen

De uitnodigingslink bevat een code: wie hem gebruikt, doet zonder akkoord mee, ook bij een open groep. De spelleider kan onder **Settings** een nieuwe link maken; de oude werkt dan niet meer.

## Accounts (optioneel)

Spelen kan zonder account. Wie zijn groepen en Pinkies wil bewaren of op een ander toestel wil verder spelen, logt in met een e-mailadres en wachtwoord. Het eerste wachtwoord kies je met een code van 6 cijfers die je per e-mail krijgt, en een vergeten wachtwoord vervang je op dezelfde manier. De code werkt 10 minuten, een keer, en alleen op het toestel waar hij is aangevraagd. Wie zijn wachtwoord vervangt, logt daarmee zijn andere toestellen uit. Wachtwoorden worden alleen gehasht bewaard (PBKDF2). Andere spelers zien het adres niet. Een account verwijderen wist het adres en de naam.

De server verstuurt de mail via SMTP met TLS. Zonder `SMTP_USER` en `SMTP_PASS` is inloggen niet zichtbaar. Herstellinks uit eerdere versies (`#/herstel/…`) blijven werken.

| Variabele | Betekenis |
|---|---|
| `SMTP_HOST` | mailserver, bijvoorbeeld `smtp.resend.com` |
| `SMTP_PORT` | standaard `465` (TLS) |
| `SMTP_USER` | gebruikersnaam, bij Resend `resend` |
| `SMTP_PASS` | wachtwoord, bij Resend een API-sleutel |
| `MAIL_FROM` | afzender, op een domein dat bij de mailserver is goedgekeurd; standaard gelijk aan `SMTP_USER` |

Weigert de mailprovider van de speler een code, dan ziet hij dat op het inlogscherm. Maak daarvoor in Resend onder **Webhooks** een webhook naar `https://jouw.adres/api/mail/events` met de gebeurtenissen `email.bounced`, `email.suppressed` en `email.failed`, en zet de ondertekensleutel (`whsec_…`) in `/data/resend-webhook.txt`. Een wijziging werkt meteen, zonder herstart. Zonder dit bestand bestaat de ingang niet.

Elke speler heeft één naam, in al zijn groepen. Is die in een groep al bezet, dan komt er daar een cijfer achter.

## Beheer

Een beheerder ziet alle gebruikers, groepen, onderwerpen, foto's en chats. Hij kan een hele groep verwijderen, met alle foto's en Pinkies, en verder niets wijzigen. Een foto die iemand nog bewaart, blijft ook voor hem geheim. Onder Codeaanvragen ziet hij wie een inlogcode vroeg (adres, tijd, versie en afloop); die regels worden na 7 dagen gewist. Het beheer staat in het gebruikersmenu.

- Wie beheerder is, staat in `/data/admin.txt`: één e-mailadres per regel. Een wijziging werkt meteen, zonder herstart.
- Log in met dat adres, **op het eigen netwerk** (rechtstreeks op de poort van de server). Via Cloudflare bestaat het beheer niet: verzoeken met de header `cf-connecting-ip` krijgen een 404. Zet de app dus niet zonder Cloudflare aan het internet.

## Lokaal

Nodig: .NET 10 en Node 22.

    ./start.sh     # bouwt en start, http://localhost:4308
    ./test.sh      # alle tests

Werk je aan de schermen, start dan ook `npm start` in `frontend/picturecheck-web` (http://localhost:4309); die gebruikt de server op poort 4308.

## Misbruikbeperking

Turnstile bij het aanmaken van een groep, 3 nieuwe groepen per IP-adres per dag (200 in totaal), 30 spelers per groep, 200 reacties per speler per dag, 10 inlogcodes per e-mailadres en 20 per IP-adres per dag (90 in totaal), 5 pogingen per code, 30 inlogpogingen per e-mailadres en 50 per IP-adres per dag, foto's tot 800 kB, groepen met één speler na 48 uur zonder activiteit weg, foto's na 30 dagen gewist.

## Bekende grenzen

- De app biedt standaard alleen live camerabeeld, maar een handige speler kan dat omzeilen (virtuele camera, rechtstreeks uploaden, een scherm fotograferen). De groep is de controle.
- Er is geen moderatie op groepsnamen in de openbare lijst.
- Op een iPhone werken meldingen alleen vanaf het beginscherm; log daar in met je account om dezelfde speler te blijven.
