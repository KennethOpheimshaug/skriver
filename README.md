# Skriver

Skriver er et enkelt skriveprogram for bøker. Det ser ut og fungerer omtrent som Word, men lagrer teksten som rene Markdown-filer, én per kapittel.
Versjonene lagres med git og kan sendes til GitHub rett fra programmet.

**Du trenger:** Windows, [Node.js](https://nodejs.org), git, og Edge eller Chrome.

**Kom i gang**

1. Lag en bokmappe med en undermappe som heter `src`. Det er der kapitlene ligger. Har du allerede en mdBook-bok, bruker du den mappen.
2. Åpne en terminal i bokmappen og hent programmet: `git clone https://github.com/KennethOpheimshaug/skriver editor`
3. Dobbeltklikk `editor/Skriver.cmd`. Programmet åpnes i et eget vindu og avsluttes når du lukker det.

**Slik bruker du det**

- **Skriv:** velg et kapittel til venstre, eller trykk **+ Nytt kapittel**. Teksten lagres automatisk rett etter at du slutter å skrive.
- **Formater:** bruk verktøylinjen til overskrifter, fet, kursiv, lister, sceneskift, fotnoter og bilder.
- **Les:** trykk **Vis boken** for å se hele boka ferdig formatert.
- **Ta vare på versjoner:** trykk **Lagre versjon** i panelet til høyre. Klikk på en versjon i historikken for å se den eller gjenopprette den.
- **Synkroniser:** **Hent** og **Send** utveksler versjoner med GitHub. Versjoner og synkronisering krever at bokmappen er et git-repo, og synkronisering at det er koblet til GitHub.


