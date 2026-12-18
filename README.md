# Esmovie 0.6 – eenvoudige vlog-editor voor Windows

## Installeren (Windows 10/11)
1. Download `Esmovie-0.6.0-Windows.zip`.
2. Rechtsklik > **Alles uitpakken…** naar bv. `C:\Users\<jij>\Esmovie`.
3. Dubbelklik op **Esmovie.exe**. Tip: rechtsklik > *Snelkoppeling maken* en zet die op je bureaublad.
4. Krijg je "Windows heeft uw pc beschermd"? Dat komt doordat de app niet digitaal ondertekend is. Je kunt dat voorkomen door **vóór het uitpakken** te rechtsklikken op de zip > **Eigenschappen** > onderaan **Blokkering opheffen** aanvinken > **OK**, en daarna pas uit te pakken. Heb je al uitgepakt? Klik dan bij de melding op **Meer info** > **Toch uitvoeren**.

## Gebruik
- **+ Clips toevoegen** (of bestanden in het venster slepen): mp4, mov, mkv, avi, webm, mts.
- **Tijdlijn**: sleep een clip om de volgorde te wijzigen, sleep aan de rand om in te korten, klik op de liniaal om de afspeelkop te verplaatsen.
- **✂ Knippen** (toets S) knipt de clip op de afspeelkop. **Verwijderen** (Delete) haalt de geselecteerde clip of tekst weg.
- **Overgangen** (nieuw in 0.4): 16 overgangen tussen clips (vervagen, via zwart, witte flits, oplossen, inzoomen, klok, cirkel, vegen en schuiven in 4 richtingen). Beweeg de muis over een overgang voor een voorbeeld. Klik erop om hem bij de geselecteerde knip te zetten, of sleep hem naar het **+** tussen twee clips in de tijdlijn. Klik op een overgang in de tijdlijn om soort en duur (0,2–3 s) te kiezen, hem te bekijken, of hem **tussen alle clips** te zetten. Tijdens een overgang lopen de clips over elkaar heen, dus de video wordt iets korter. Vink ook *fade-in aan het begin* of *fade-out aan het eind* aan.
- **✨ Effecten per clip** (nieuw in 0.6): klik een clip in de tijdlijn aan en kies in het paneel *Aanpassen* onder *Effecten*. **Snelheid**: super slow-mo 0,25×, slow-mo 0,5×, 1,5×, snel 2×, turbo 4×. **Beeld**: zwart-wit, oude film, felle kleuren, disco (regenboog), negatief, dromerig, horror, spiegelen, dramatische zoom, aardbeving. **Stem en geluid**: kathedraal (galm), autotune, robotstem, heliumstem, monsterstem, echo, telefoon, onder water, keihard. Alleen voor een stukje? Knip eerst (S). Je ziet en hoort alles meteen in de preview (een stem-effect wordt de eerste keer even voorbereid) en precies zo in de export. Met **Op alle clips zetten** geef je alle clips dezelfde effecten.
- **+ Tekst toevoegen**: tekst, tijd, plaats, grootte en kleur aanpassen rechts.
- **♪ Achtergrondmuziek**: mp3/wav/m4a; wordt herhaald als hij te kort is en vervaagt aan het eind. Volumes apart instelbaar.
- **Geluidseffecten** (nieuw in 0.2): 30 ingebouwde effecten (boom, whoosh, ding, ba-dum-tss, wah-wah-wahhh, toeter, krekels, ka-ching, riser, glitch…). Klik ▶ om te luisteren, **+** om het effect op de afspeelkop te zetten, of sleep het naar de tijdlijn. In het spoor *Effecten* kun je het verslepen; rechts stel je start en volume (tot 200%) in.
- **Eigen geluiden**: met **+ Eigen geluiden importeren** zet je je eigen mp3/wav-memegeluiden in de lijst (categorie *Mijn geluiden*). Ze worden gekopieerd naar `%APPDATA%\Esmovie\Mijn geluiden`; je kunt daar ook zelf bestanden in zetten.
- **🔥 Top 100 virale geluiden** (nieuw in 0.3): lijst met bekende meme-geluiden (vine boom, bruh, emotional damage, metal pipe…). **⬇ Toevoegen** zoekt het geluid op YouTube en zet het in *Mijn geluiden*. Met **YouTube** of **Myinstants** zoek je zelf in je browser.
- **🔗 Geluid van link toevoegen**: plak een link van YouTube, TikTok, Instagram of een soundboard-site; optioneel alleen een stukje (van/tot seconden). De eerste keer haalt de app de downloadhulp *yt-dlp* op.
- **Updates**: Esmovie kijkt bij het starten of er een nieuwe versie is en kan zichzelf bijwerken (knop **Updates** rechtsboven).
- **Formaat**: liggend 16:9, staand 9:16 of vierkant.
- **Exporteren naar MP4**: 1080p, 30 fps, H.264 + AAC.
- **Opslaan/Openen**: bewaart je project als `.esmovie` (de videobestanden zelf blijven waar ze staan).
- Sneltoetsen: spatie = afspelen, Ctrl+Z / Ctrl+Y = ongedaan/opnieuw, pijltjes = frame verder/terug, Ctrl+S = opslaan.

## Voor ontwikkelaars
- `npm install`, daarna `npm start` (vereist `ffmpeg` in PATH).
- Windows-build: zet `ffmpeg.exe` (Windows x64) in `vendor/win/` en draai `npm run dist:win`.
- Code: `src/main.js` (venster, dialogen), `src/ffmpeg.js` (uitlezen + export), `src/fxdefs.js` (clip-effecten, gedeeld door preview en export), `src/fxaudio.js` (stem-effecten voor de preview), `src/renderer/` (editor).
