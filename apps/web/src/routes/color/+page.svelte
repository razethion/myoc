<script lang="ts">
import Navbar from '#lib/components/Navbar.svelte'
import type {PageData} from './$types'

let {data}: {data: PageData} = $props()

const pageTitle = 'How color spaces work'
</script>

<svelte:head>
    <title>{pageTitle} | MyOC</title>
    <meta name="description" content="Learn why artwork can change color after upload, how to choose a color profile, and how MyOC preserves color in gallery images." />
</svelte:head>

{#snippet placeholder(description: string)}
    <figure class="card my-6 rounded-box border border-dashed border-base-content/30 bg-base-200">
        <figcaption class="mx-auto grid min-h-36 max-w-lg place-content-center gap-2 p-6 text-center sm:min-h-44">
            <span class="text-sm font-semibold text-base-content/70">Image placeholder</span>
            <span>{description}</span>
        </figcaption>
    </figure>
{/snippet}

<Navbar shell={data.shell} />

<main class="mx-auto max-w-6xl px-5 pb-20 pt-8 sm:px-10 sm:pt-12">
    <article aria-labelledby="article-title">
        <header class="rounded-box border border-base-300 bg-base-200 p-6 sm:p-10 lg:p-12">
            <h1 id="article-title" class="max-w-3xl text-4xl font-bold tracking-tight sm:text-6xl">{pageTitle}</h1>
            <p class="mt-4 max-w-2xl text-lg leading-relaxed text-base-content/80 sm:text-xl">
                Why your art can look different after you post it, what your screen has to do with it, and how to share colors you feel good about.
            </p>
        </header>

        <div class="mt-9 grid gap-10 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-16">
            <nav aria-label="On this page" class="self-start border-b border-base-300 pb-6 lg:sticky lg:top-36 lg:border-b-0 lg:pb-0">
                <h2 class="text-sm font-semibold">On this page</h2>
                <ul class="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-1">
                    <li><a class="link" href="#after-upload">Why colors shift after upload</a></li>
                    <li><a class="link" href="#color-spaces">What a color space does</a></li>
                    <li><a class="link" href="#choose-a-profile">Choose a color profile</a></li>
                    <li><a class="link" href="#myoc">How MyOC handles color</a></li>
                </ul>
            </nav>

            <div class="max-w-prose space-y-12 text-lg leading-relaxed">
                <section id="after-upload" class="scroll-mt-48 md:scroll-mt-36 space-y-4" aria-labelledby="after-upload-title">
                    <h2 id="after-upload-title" class="text-2xl font-bold tracking-tight sm:text-3xl">Why colors shift after upload</h2>
                    <p>
                        Have you ever uploaded your art to Twitter, Discord, or Toyhouse and thought, “Wait, where did my colors go?”
                        Maybe the bright orange in your character’s jacket looks flatter in the upload, or the shadows you could see
                        on your iPad almost disappear on your laptop.
                    </p>
                    <p>
                        That color shift might come down to the color profile you used. A color profile tells apps how to read
                        the colors in your image. If that profile gets dropped when you export or upload your art, another app might
                        read the same file differently. That bright orange you picked can end up looking duller than you intended.
                    </p>
                    {@render placeholder('Side-by-side screenshots of the same artwork in the drawing app and after upload. Label the areas where the colors shifted.')}
                </section>

                <section id="color-spaces" class="scroll-mt-48 md:scroll-mt-36 space-y-4 border-t border-base-300 pt-8" aria-labelledby="color-spaces-title">
                    <h2 id="color-spaces-title" class="text-2xl font-bold tracking-tight sm:text-3xl">What a color space does</h2>
                    <p>
                        A <strong>color space</strong> gives color numbers a meaning. In an RGB image, each pixel mixes red, green,
                        and blue. The color space defines the red, green, and blue you start with and how those mixtures look.
                        The range of colors a space can describe is its <strong>gamut</strong>. Think of sRGB as a palette with
                        enough colors for most web art. Display P3 can describe some stronger reds, oranges, and greens.
                    </p>
                    <p>
                        Take <code class="rounded-field bg-base-200 px-1.5 py-0.5 text-base">#FF0000</code>. It reads as “all red,
                        zero green, zero blue.” On the web, a CSS hex code refers to sRGB, so that code still means sRGB red on a P3 screen.
                        Give those same channel values to a Display P3 canvas and you get a different, more saturated red.
                        A color-managed browser or drawing app uses the image’s profile and the display’s own color information
                        to show each red as accurately as the screen allows.
                    </p>
                    {@render placeholder('Two labeled swatches showing full red in sRGB and Display P3. Include a note that the display’s gamut can limit the visible difference.')}
                    <h3 class="text-xl font-semibold">What happens when you convert an image?</h3>
                    <p>
                        Imagine you’ve painted a jacket in Display P3 and want to share it in sRGB. Your app reads the P3 profile
                        to find the intended color of each pixel. Then it works out the sRGB numbers that will give you the same
                        look wherever possible. A muted blue zipper might look the same after conversion even though its numbers change.
                        If you <strong>assign</strong> sRGB instead, the app keeps the numbers and reads them using a different
                        profile. That can change even the colors both spaces can show.
                    </p>
                    <p>
                        Now imagine the jacket has two shades of vivid orange, and both are too saturated for sRGB. The app has to
                        pick oranges that sRGB <em>can</em> describe. The <strong>rendering intent</strong> tells it what to prioritize
                        when making that choice.
                    </p>
                    <ul class="list-disc space-y-3 pl-6">
                        <li>
                            <strong>Relative colorimetric</strong> generally keeps the colors that already fit. It might bring both
                            vivid oranges down to a similar, less saturated orange. The zipper stays close to the original, but the
                            difference between the jacket’s two shades can get harder to see. When different colors collapse to the same
                            limit, that’s called <strong>clipping</strong>.
                        </li>
                        <li>
                            <strong>Perceptual</strong> can shift colors that already fit, too. It might tone down a whole stretch of
                            oranges so that the jacket’s highlight still looks stronger than the fabric around it. A few colors may
                            shift a little more, but you can keep more of the visible steps in a gradient.
                        </li>
                    </ul>
                    <p>
                        Exactly how the colors shift depends on the app and profiles. If your app lets you preview both intents,
                        look at the areas that matter to you, like the edge of a highlight or the steps in a gradient.
                    </p>
                    {@render placeholder('Three crops of a jacket with a vivid orange gradient. Label the Display P3 original and the two sRGB conversions, and point out where neighboring shades merge or stay distinct.')}
                    <h3 class="text-xl font-semibold">Why the same file looks different on two screens</h3>
                    <p>
                        A file’s gamut is the range it can <em>describe</em>. A display’s gamut is the range it can actually
                        <em>show</em>. Apple uses P3 widely across its recent iPhones, iPads, and Macs. For example, the iPhone 17,
                        iPad Air, and MacBook Air all list wide color (P3). That helps explain why an orange you picked on an iPad
                        may look more vivid there than on a screen that mainly covers sRGB. Check the specs for your model,
                        since coverage varies.
                    </p>
                    <p>
                        <strong>OLED</strong> pixels make their own light and can turn off for black. That can make a night scene feel
                        deeper, even when the screen is showing the same palette. <strong>IPS</strong> is a type of LCD that uses a
                        backlight and color filters. Different backlights and filters produce different gamuts. For example, the OLED
                        iPhone 17 and the IPS iPad Air both support P3. The panel type tells you how a screen makes light. Gamut
                        coverage tells you how much of a color space it can show.
                    </p>
                    <p>
                        Two screens with similar gamut coverage can still look different. Brightness changes how light and dark
                        areas feel, and a screen with a warm <strong>white point</strong> (the shade of white it shows) can make a
                        neutral gray look creamy. Night Shift warms the screen, and True Tone changes the display to suit the room’s
                        lighting. Glare can make subtle shadow details harder to see. Those differences can happen with the exact
                        same file open on both devices.
                    </p>
                    <p class="text-sm text-base-content/75">
                        <a class="link" href="https://www.w3.org/TR/css-color-4/#predefined">W3C guide to RGB color spaces</a>,
                        <a class="link" href="https://www.color.org/specifications/ICC.1-2022-05.pdf">ICC guide to rendering intents (PDF)</a>,
                        and <a class="link" href="https://www.eizo.com/library/basics/oled/">EIZO’s guide to OLED and LCD</a>.
                        Apple display specs for <a class="link" href="https://www.apple.com/iphone-17/specs/">iPhone 17</a>,
                        <a class="link" href="https://www.apple.com/ipad-air/specs/">iPad Air</a>, and
                        <a class="link" href="https://www.apple.com/macbook-air/specs/">MacBook Air</a>.
                    </p>
                </section>

                <section id="choose-a-profile" class="scroll-mt-48 md:scroll-mt-36 space-y-4 border-t border-base-300 pt-8" aria-labelledby="choose-a-profile-title">
                    <h2 id="choose-a-profile-title" class="text-2xl font-bold tracking-tight sm:text-3xl">Choose a color profile</h2>
                    <p>
                        <strong>If you make art for the web, sRGB is a good starting point.</strong> Choose it for your canvas
                        and leave the color profile embedded when you export, if your app offers that option. Already have a
                        Display P3 painting you love? Keep the original, convert a copy to sRGB, and check the brightest colors
                        and smoothest gradients in that copy before you post.
                    </p>
                    <p>
                        Procreate on compatible iPads can default to Display P3 for the Screen Size preset. To make an sRGB
                        canvas, open the Gallery, tap <strong>+</strong>, then tap the custom canvas icon. Open
                        <strong>Color profile</strong> and choose <strong>sRGB IEC61966-2.1</strong>.
                    </p>
                    {@render placeholder('Screenshot of Procreate’s Custom Canvas settings on iPad with the Color profile tab open and sRGB IEC61966-2.1 selected.')}
                    <h3 class="text-xl font-semibold">Give your monitor or drawing tablet a reliable baseline</h3>
                    <p>
                        If your drawing screen makes everything look blue, you might warm up your art to compensate.
                        On another screen, the finished piece may then look too yellow. <strong>Calibration</strong> adjusts a
                        screen toward a target, such as a set brightness and a neutral-looking white. <strong>Profiling</strong>
                        measures how the screen actually shows colors so that color-managed apps can account for it.
                    </p>
                    <ol class="list-decimal space-y-3 pl-6">
                        <li>
                            <strong>Start with steady lighting and settings.</strong> Reduce glare, set a comfortable brightness,
                            and turn off vivid presets and automatic changes like Night Shift or True Tone while judging color.
                            Compatible iPad Pro models have a Reference Mode for color checks.
                        </li>
                        <li>
                            <strong>Measure each screen you draw or review on if your setup supports it.</strong> A colorimeter is
                            a small sensor that reads patches of color on your screen. Its software can guide the adjustments and
                            create an ICC display profile. Use the profile for the screen it was made for. Your main monitor and
                            your pen display each need their own measurements, and it helps to recheck them over time.
                        </li>
                        <li>
                            <strong>Check your exported copy on another device.</strong> Look for the details you’d miss most,
                            such as two similar skin tones or a line that disappears into a shadow. Calibration gives you a
                            consistent screen to make decisions on. Each viewer’s screen still has its own limits and settings.
                        </li>
                    </ol>
                    {@render placeholder('Photo of a colorimeter measuring a pen display, with a screenshot showing which display profile is assigned to the pen display and which is assigned to the monitor.')}
                    <h3 class="text-xl font-semibold">If you’re printing your work</h3>
                    <p>
                        Print usually takes more planning. A screen makes light, while ink on paper reflects it. A glowing green
                        that looks great on your tablet may come out softer on matte paper. Ask your print shop which profile and
                        file format it expects. If it supplies a printer profile, your app’s <strong>soft proof</strong> can
                        simulate the print on your screen so you can spot changes before ordering.
                    </p>
                    <p class="text-sm text-base-content/75">
                        <a class="link" href="https://help.procreate.com/procreate/handbook/colors/colors-profiles">Procreate’s guide to color profiles</a>,
                        <a class="link" href="https://www.color.org/displaycalibration/">ICC’s display calibration guide</a>,
                        <a class="link" href="https://101.wacom.com/userhelp/en/ColorManager.htm">Wacom’s pen display calibration guide</a>,
                        and <a class="link" href="https://support.apple.com/en-us/111792">Apple’s guide to Reference Mode</a>.
                    </p>
                </section>

                <section id="myoc" class="scroll-mt-48 md:scroll-mt-36 space-y-4 border-t border-base-300 pt-8" aria-labelledby="myoc-title">
                    <h2 id="myoc-title" class="text-2xl font-bold tracking-tight sm:text-3xl">How MyOC handles color</h2>
                    <p>
                        <strong>Your gallery original.</strong> If you upload a Display P3 PNG with its profile embedded, MyOC
                        keeps that file and profile. If an RGB PNG arrives with no color information, MyOC adds an sRGB tag and
                        leaves the pixel values alone. The tag tells the browser how to read the numbers that are already there.
                    </p>
                    <p>
                        <strong>The gallery preview.</strong> MyOC makes a smaller AVIF for browsing. Still previews can preserve
                        recognized embedded ICC profiles, including sRGB, Display P3, Rec. 2020, BT.601 (525- and 625-line),
                        and BT.470 M. If you upload a file tagged Adobe RGB or ProPhoto RGB, for example, MyOC preserves the
                        gallery original and converts the still preview to sRGB.
                    </p>
                    <p>
                        <strong>When the profile is missing.</strong> The still preview encoder uses sRGB when it receives a file
                        without an embedded ICC profile. If an export dropped the profile from a P3 painting, the preview can
                        read those P3 numbers as sRGB and make a vivid red look flatter. To share that painting in P3, export
                        it again with the Display P3 profile embedded. For an sRGB copy, convert it to sRGB before exporting.
                    </p>
                    {@render placeholder('A MyOC gallery screenshot beside the original Display P3 export, with the preview and original labeled.')}
                </section>
            </div>
        </div>
    </article>
</main>
