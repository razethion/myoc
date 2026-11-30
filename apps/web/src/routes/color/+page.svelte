<script lang="ts">
import ColorProfileDetector from '#lib/components/ColorProfileDetector.svelte'
import Navbar from '#lib/components/Navbar.svelte'
import {page} from '$app/state'
import type {PageData} from './$types'

let {data}: {data: PageData} = $props()

const pageTitle = 'Why does my art look different when I upload it?'
const metaTitle = 'Art colors look weird after uploading? Here’s why! | MyOC'
const metaDescription =
    'Your art looked vibrant until you uploaded it. Here’s why colors turn dull or washed out—and how sRGB, Display P3, and export settings can help.'
const socialImageAlt = 'CIE 1931 chromaticity diagram showing visible colors, wavelengths, and color temperatures'
let canonicalUrl = $derived(new URL('/color', page.url.origin).toString())
let socialImageUrl = $derived(new URL('/assets/color-gamut.jpg', page.url.origin).toString())
</script>

<svelte:head>
    <title>{metaTitle}</title>
    <meta name="description" content={metaDescription} />
    <meta name="keywords" content="art colors change after upload, washed out artwork, color profiles, sRGB, Display P3, color management" />
    <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
    <meta name="application-name" content="MyOC" />
    <link rel="canonical" href={canonicalUrl} />

    <meta property="og:title" content={metaTitle} />
    <meta property="og:description" content={metaDescription} />
    <meta property="og:type" content="article" />
    <meta property="og:url" content={canonicalUrl} />
    <meta property="og:site_name" content="MyOC" />
    <meta property="og:locale" content="en_US" />
    <meta property="og:image" content={socialImageUrl} />
    <meta property="og:image:width" content="693" />
    <meta property="og:image:height" content="774" />
    <meta property="og:image:type" content="image/jpeg" />
    <meta property="og:image:alt" content={socialImageAlt} />

    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content={metaTitle} />
    <meta name="twitter:description" content={metaDescription} />
    <meta name="twitter:image" content={socialImageUrl} />
    <meta name="twitter:image:alt" content={socialImageAlt} />
</svelte:head>

<Navbar shell={data.shell} />

<main class="mx-auto max-w-6xl px-5 pb-20 pt-8 sm:px-10 sm:pt-12">
    <article aria-labelledby="article-title">
        <header class="rounded-box border border-base-300 bg-base-200 p-6 sm:p-10 lg:p-12">
            <h1 id="article-title" class="max-w-3xl text-4xl font-bold tracking-tight sm:text-6xl">{pageTitle}</h1>
        </header>
        <div class="mx-auto mt-9 max-w-prose space-y-12 text-lg leading-relaxed">
                <section id="after-upload" class="scroll-mt-48 md:scroll-mt-36 space-y-4" aria-labelledby="article-title">
                    <p>Have you ever uploaded your art to Twitter, Discord, or another app and thought, “Wait, where did my colors go? Why does this look so desaturated?” Maybe the bright orange in your character’s jacket looks flatter after uploading, or the detail in shadows you could see on your iPad practically disappear on your laptop.</p>
                    <p>That color shift might come down to the color profile you used - or maybe didn’t use! A color profile tells apps how to interpret the colors in your image. If that profile gets dropped when you export or upload your art, or an app can’t interpret it properly, the same image can end up looking different. Your screen matters, too. Even when an app reads the file correctly, another screen might not be able to show all the colors you picked.</p>
                    <div class="my-6 grid gap-4 sm:grid-cols-3">
                        <figure class="card overflow-hidden border border-base-300 bg-base-200">
                            <img src="/assets/color-display-p3.avif" alt="Display P3 original" width="800" height="800" class="aspect-square w-full" />
                            <figcaption class="p-4 text-sm leading-relaxed">Display P3 original</figcaption>
                        </figure>
                        <figure class="card overflow-hidden border border-base-300 bg-base-200">
                            <img src="/assets/color-srgb-converted.avif" alt="Correctly converted to sRGB" width="800" height="800" class="aspect-square w-full" />
                            <figcaption class="p-4 text-sm leading-relaxed">Correctly converted to sRGB</figcaption>
                        </figure>
                        <figure class="card overflow-hidden border border-base-300 bg-base-200">
                            <img src="/assets/color-srgb-misinterpreted.avif" alt="P3 opened without color management, then exported as sRGB" width="800" height="800" class="aspect-square w-full" />
                            <figcaption class="p-4 text-sm leading-relaxed">P3 opened without color management, then exported as sRGB</figcaption>
                        </figure>
                    </div>
                </section>

                <section id="color-spaces" class="scroll-mt-48 md:scroll-mt-36 space-y-4" aria-labelledby="color-spaces-title">
                    <h2 id="color-spaces-title" class="text-2xl font-bold tracking-tight sm:text-3xl">What is a color space?</h2>
                    <p>First, we need to understand what those color numbers actually mean. Displays mix red, green, and blue light to make the colors we see. In an RGB image, each pixel has numbers that describe how much of those three colors to use.</p>
                    <p>But what even is “red”? How do we decide what “true red” looks like? Not every display produces exactly the same shade, and some screens can show vivid colors that others can’t. Even two monitors of the same model can differ slightly, and display brightness is extremely variable!</p>
                    <p>A color space gives those numbers a defined meaning. It specifies the red, green, and blue they refer to, along with how the numbers relate to light intensity. Two common color spaces you’ll encounter when making digital art are sRGB and Display P3 (Sometimes called Image P3 in Adobe software).</p>
                    <p>The range of colors a space can describe is called its gamut. Display P3 has a wider gamut than sRGB: it can describe some stronger reds, oranges, and greens that sRGB can’t.</p>
                    <p>If you’re used to picking colors with hex codes, you already work with RGB numbers. In an sRGB image, #FF0000 means red at 255, with green and blue at zero. Convert that color to Display P3, and its values become approximately red at 234, green at 51, and blue at 35. The numbers change so that the intended color stays the same.</p>
                    <div class="my-6 grid gap-4 sm:grid-cols-2">
                        <figure class="card overflow-hidden border border-base-300 bg-base-200">
                            <img src="/assets/color-swatch-p3.avif?v=green" alt="#00FF01 rendered as P3" width="320" height="180" class="aspect-video w-full" />
                            <figcaption class="p-4 text-sm leading-relaxed">#00FF01 rendered as P3<span class="mt-2 block">Some users may not be able to see this color accurately.</span></figcaption>
                        </figure>
                        <figure class="card overflow-hidden border border-base-300 bg-base-200">
                            <img src="/assets/color-swatch-srgb.avif?v=green" alt="#00FF01 rendered as sRGB" width="320" height="180" class="aspect-video w-full" />
                            <figcaption class="p-4 text-sm leading-relaxed">#00FF01 rendered as sRGB</figcaption>
                        </figure>
                        <figure class="card overflow-hidden border border-base-300 bg-base-200">
                            <img src="/assets/color-swatch-converted.avif?v=green" alt="Display P3 green correctly converted to sRGB" width="320" height="180" class="aspect-video w-full" />
                            <figcaption class="p-4 text-sm leading-relaxed">Display P3 green correctly converted to sRGB</figcaption>
                        </figure>
                        <figure class="card overflow-hidden border border-base-300 bg-base-200">
                            <img src="/assets/color-swatch-simulated.avif?v=green" alt="#87F570 rendered as sRGB (simulated saturation loss)" width="320" height="180" class="aspect-video w-full" />
                            <figcaption class="p-4 text-sm leading-relaxed">#87F570 rendered as sRGB (simulated saturation loss)</figcaption>
                        </figure>
                    </div>
                    <p>Keep the original numbers (255, 0, 0) but interpret them as Display P3 instead, and you get a different, more saturated red. The numbers alone aren’t enough; you also need to know which color space they belong to. That’s where a color profile comes in. An image’s embedded profile tells an app how to interpret its color numbers. A display profile describes how a particular screen reproduces color. A color-managed app uses those two profiles together to work out how to show your image as accurately as the screen allows.</p>
                    <p>Calibration helps adjust a display toward chosen targets, such as brightness and white point. Profiling measures how it actually displays color. Together, they help give you a consistent screen to work on, although they can’t make a display show colors beyond its physical limits. While your computer monitor or drawing tablet might be capable of displaying 100% of the P3 color space, it might not actually be calibrated properly. Many cheap computer monitors tend to have a blue or green hue cast, which you’d want to correct for.</p>
                    <p>There’s many different products on the market that allow you to calibrate your displays; Datacolor, x-rite, and Calibrite all make reliable display calibration products; just make sure you buy one that’s compatible with your monitor.</p>
                    <p>There’s many other factors that can affect what colors look like on your display. The actual display technology itself is a big one - like having a backlit IPS display, or an OLED display. But brightness, color temperature, white point, glare, and even what angle you’re looking at your screen from all matter when it comes to how you see color. Additionally, having settings like night shift or true tone on can impact how you’re seeing colors.</p>
                    <p>File type matters too! While basically all modern formats natively support embedded color profiles (also called ICC profiles), there’s a few exemptions. GIFs “technically” support this, but most websites do not interpret it properly, and you shouldn’t rely on it. It’s best to make GIFs in sRGB. BMP has versions, and only V5 BMPs support ICC profiles. Again, don’t expect a website to automatically work with these. And finally, SVGs are CSS color definitions, which are going to make color interpretation much more difficult.</p>
                    <section id="browser-color-management" class="space-y-3" aria-labelledby="browser-color-management-title">
                        <h3 id="browser-color-management-title" class="text-xl font-semibold">Your browser matters, too</h3>
                        <p>Some browser and display combinations do not render color profiles as expected. Even with the correct profile embedded, the result can depend on your browser version, operating system, graphics settings, display profile, and whether HDR is enabled.</p>
                        <p>On the setup used while writing this article, Firefox appeared to give the most reliable results. Edge showed part of the apparent color and contrast difference, while Chrome appeared to render the examples within sRGB, hiding the extra P3 colors. These are observations from that setup, not a guarantee of how those browsers will behave on yours.</p>
                        <p>Chrome does support Display P3 and other wide-gamut colors; it does not universally flatten everything to sRGB. If your art looks different in one browser, compare the same file in Firefox and another browser on the same screen before changing your artwork. A browser still cannot make an sRGB-only screen reproduce colors outside its gamut. <a class="link" href="https://developer.chrome.com/docs/css-ui/access-colors-spaces">Chrome’s guide to wide-gamut color</a></p>
                    </section>
                    <p>So, in one paragraph: Some displays are capable of emitting more vibrant colors than others. An iPad pro can display many more colors than a cheap chromebook can. Color spaces allow you to ensure that the colors in your art is interpreted the same everywhere.</p>
                </section>

                <section id="choose-a-profile" class="scroll-mt-48 md:scroll-mt-36 space-y-4" aria-labelledby="choose-a-profile-title">
                    <h2 id="choose-a-profile-title" class="text-2xl font-bold tracking-tight sm:text-3xl">So why does my art get desaturated? How do I fix it?</h2>
                    <ColorProfileDetector />
                    <p>Typically, this happens for two reasons. If your software exported your artwork without an embedded color profile, the W3C standard is that the image should be interpreted as sRGB. If the image was drawn in a color space outside of sRGB, then the colors will convert improperly. The second reason this can happen is usually due to conversion and compression. When you upload an image to a website, they might generate multiple copies of it. Some modern websites generate over a dozen of them, for different rendering sizes. If the backend software that compresses and converts the image doesn’t take into account the color space of the image, the conversion can cause the image to display differently.</p>
                    <p>If you’re a digital artist, doing commissions online and selling those products to people who will also use them online, always working in sRGB is a good starting point. Choose it for your canvas and leave the color profile embedded when you export. If you do that, you’ll basically never end up with weird color rendering issues. sRGB already contains a very wide color gamut that you’ll be happy with. However, if you find yourself wanting more, using a common profile like P3 is totally acceptable, if you export the images using the correct settings.</p>
                    <p>Already have a Display P3 painting you love? Keep the original, convert a copy to sRGB, and check the brightest colors and smoothest gradients in that copy before you post.</p>
                    <div id="software-color-settings" class="space-y-3">
                        <h3 class="text-xl font-semibold">Choose a color profile in your drawing app</h3>
                        <details class="collapse collapse-arrow border border-base-300 bg-base-200">
                            <summary class="collapse-title font-semibold">Photoshop</summary>
                            <div class="collapse-content space-y-3">
                                <p>Open <strong>File → New</strong>, choose <strong>RGB Color</strong>, and expand <strong>Advanced Options</strong>. Set <strong>Color Profile</strong> to <strong>sRGB IEC61966-2.1</strong> before creating the document.</p>
                                <figure class="space-y-2">
                                    <a href="/assets/color-settings-photoshop.avif" class="block">
                                        <img src="/assets/color-settings-photoshop.avif" alt="Photoshop’s New Document dialog, with an arrow pointing to the sRGB color profile in Advanced Options." width="1107" height="712" loading="lazy" class="h-auto w-full rounded-box" />
                                    </a>
                                    <figcaption class="text-sm"><a class="link" href="https://helpx.adobe.com/photoshop/desktop/create-open-import-images/create-images/create-a-new-image-in-photoshop.html">Photoshop’s new document guide</a></figcaption>
                                </figure>
                            </div>
                        </details>
                        <details class="collapse collapse-arrow border border-base-300 bg-base-200">
                            <summary class="collapse-title font-semibold">Clip Studio Paint</summary>
                            <div class="collapse-content space-y-3">
                                <p>In versions with these controls, open <strong>Edit → Canvas Properties</strong>, enable <strong>Color profile</strong>, and choose <strong>sRGB IEC61966-2.1</strong> under <strong>Working profile</strong>. Check that <strong>Embedded profile</strong> reflects your selected RGB profile. You can also choose it when creating a new canvas.</p>
                                <figure class="space-y-2">
                                    <a href="/assets/color-settings-clip-studio.avif" class="block">
                                        <img src="/assets/color-settings-clip-studio.avif" alt="Clip Studio Paint’s Canvas Properties dialog, with the Color profile, Working profile, and Embedded profile settings highlighted." width="503" height="537" loading="lazy" class="mx-auto h-auto w-full max-w-lg rounded-box" />
                                    </a>
                                    <figcaption class="text-sm"><a class="link" href="https://help.clip-studio.com/en-us/manual_en/210_file/Preview_of_color_profile.htm">Clip Studio Paint’s color profile guide</a></figcaption>
                                </figure>
                            </div>
                        </details>
                        <details class="collapse collapse-arrow border border-base-300 bg-base-200">
                            <summary class="collapse-title font-semibold">Procreate</summary>
                            <div class="collapse-content space-y-3">
                                <p>In the Gallery, tap <strong>+</strong>, then the custom canvas icon. Open <strong>Color profile → RGB</strong> and choose <strong>sRGB IEC61966-2.1</strong> before tapping <strong>Create</strong>.</p>
                                <figure class="space-y-2">
                                    <a href="/assets/color-settings-procreate.avif" class="block">
                                        <img src="/assets/color-settings-procreate.avif" alt="Procreate’s Custom Canvas color profile settings, with the sRGB profile selected under RGB." width="1240" height="396" loading="lazy" class="h-auto w-full rounded-box" />
                                    </a>
                                    <figcaption class="text-sm"><a class="link" href="https://help.procreate.com/procreate/handbook/colors/colors-profiles">Procreate’s color profile guide</a></figcaption>
                                </figure>
                            </div>
                        </details>
                        <details class="collapse collapse-arrow border border-base-300 bg-base-200">
                            <summary class="collapse-title font-semibold">FireAlpaca</summary>
                            <div class="collapse-content space-y-3">
                                <p>Open <strong>File → New</strong> and select the <strong>Color</strong> tab. Under <strong>RGB Profile</strong>, select an <strong>sRGB</strong> ICC profile before creating the image.</p>
                                <figure class="space-y-2">
                                    <a href="/assets/color-settings-firealpaca.avif" class="block">
                                        <img src="/assets/color-settings-firealpaca.avif" alt="FireAlpaca’s new canvas dialog, with an arrow pointing to Select RGB Profile on the Color tab." width="403" height="652" loading="lazy" class="mx-auto h-auto w-full max-w-sm rounded-box" />
                                    </a>
                                    <figcaption class="text-sm"><a class="link" href="https://firealpaca.com/download/">FireAlpaca’s color management release notes</a></figcaption>
                                </figure>
                            </div>
                        </details>
                        <details class="collapse collapse-arrow border border-base-300 bg-base-200">
                            <summary class="collapse-title font-semibold">Krita</summary>
                            <div class="collapse-content space-y-3">
                                <p>Open <strong>File → New → Custom Document → Dimensions</strong>. In the <strong>Colour</strong> section, use <strong>RGB/Alpha</strong> and choose <strong>sRGB-elle-V2-srgbtrc.icc</strong> in <strong>Profile</strong> for an ordinary sRGB canvas.</p>
                                <figure class="space-y-2">
                                    <a href="/assets/color-settings-krita.avif" class="block">
                                        <img src="/assets/color-settings-krita.avif" alt="Krita’s Create New Document dialog, with an arrow pointing to the Profile selector, currently showing Adobe RGB (1998)." width="553" height="470" loading="lazy" class="mx-auto h-auto w-full max-w-xl rounded-box" />
                                    </a>
                                    <figcaption class="text-sm">The screenshot shows where the selector is; choose sRGB instead of the Adobe RGB (1998) shown here. <a class="link" href="https://docs.krita.org/en/general_concepts/colors/color_managed_workflow.html">Krita’s color management guide</a></figcaption>
                                </figure>
                            </div>
                        </details>
                        <details class="collapse collapse-arrow border border-base-300 bg-base-200">
                            <summary class="collapse-title font-semibold">PaintTool SAI</summary>
                            <div class="collapse-content space-y-3">
                                <p>PaintTool SAI 1 does not provide ICC color management. Its RGB exports are untagged, so browsers generally assume sRGB. RGB describes the color model; it does not identify a specific color space by itself.</p>
                                <p>This is version-dependent: SYSTEMAX’s rewritten SAI 2 development builds include basic ICC handling, applying sRGB to color images and sGray to grayscale images while retaining profiles from imported images. Use the checker above to inspect what your version actually exports. <a class="link" href="https://systemax.jp/ja/sai/devdept.html">SYSTEMAX’s SAI development notes</a></p>
                            </div>
                        </details>
                    </div>
                    <p>When converting your artwork to another color space, you may be asked what “rendering intent” to use. This is most commonly seen when printing, because printers are generally highly restricted in what colors they can actually produce (all of this color jargon applies to printers too! Even your paper has a color profile! If you print your art yourself, you should look further into this!)</p>
                    <p>Because color spaces aren’t 1:1, we have to decide what to do with out-of-gamut colors. For example, the brightest P3 red is far outside of sRGB’s color space. We decide how to interpret that using one of these four rendering intents:</p>
                    <ul class="list-disc space-y-3 pl-6">
                        <li>Relative Colorimetric: Aims to preserve colors that already fit in the destination space, while adjusting for difference in white point. Out-of-gamut colors are brought within the available range. Two P3 vivid oranges might turn into the same orange in sRGB after conversion, making it harder to distinguish. This concept is called clipping.</li>
                        <li>Perceptual: Aims to prioritize the overall appearance of the image, and the relationship of colors to eachother. Where supported, it can adjust colors that already fit as well, to make room for those that don’t. Two P3 vivid oranges might turn into two sRGB oranges, if it can also desaturate surrounding oranges so the highlight remains distinct. Individual colors may change more, but their relationships can be better preserved. It can be useful when converting artwork with many out-of-gamut colors or subtle gradients - however, perceptual may offer no difference when converting common profiles due to limitations in the profiles.</li>
                        <li>Saturation: Aims to preserve vividness over precise color matching. It can change huge and lightness to maintain strong colorful results. This is best used when printing charts and graphics, for when you just want punchy colors instead of absolute accuracy.</li>
                        <li>Absolute Colorimetric: Aims to preserve measurable colors, including the source’s whitepoint, rather than adapting to the whitepoint at the destination. Its main use is proofing: simulating how something will look under specific output conditions. For example, a print preview might show the cream color of the intended paper instead of treating the paper as neutral white. It still can’t reproduce colors outside the destination’s gamut, and it generally isn’t needed when preparing artwork for ordinary online viewing.</li>
                    </ul>
                    <p>For an sRGB copy intended to be shared online, we always recommend using Relative Colorimetric with Black Point Compensation enabled. That setting helps account for differences in the darkest tones the source and destination can reproduce.</p>
                </section>

                <section id="myoc" class="scroll-mt-48 md:scroll-mt-36 space-y-4" aria-labelledby="myoc-title">
                    <h2 id="myoc-title" class="text-2xl font-bold tracking-tight sm:text-3xl">How MyOC handles color</h2>
                    <p>MyOC aims to preserve your artwork’s intended colors while keeping gallery browsing fast. We store gallery originals in their uploaded format without recompressing or converting their image pixels, and retain their existing embedded color information. Use “Download original” to retrieve the stored gallery original.</p>
                    <p>For eligible RGB PNGs that contain no color-space information, MyOC adds an sRGB tag without changing the pixel data. This change is non-destructive and only changes metadata in the file. PNGs that already declare color information are left unchanged. This tag tells the browser how to interpret the existing numbers; it cannot recover a missing profile. If your artwork was created in Display P3 but exported without its color information, MyOC cannot reliably identify that from the pixels alone. We therefore assume sRGB, consistent with the W3C requirement for interpreting untagged images on the web.</p>
                    <p>For gallery browsing, MyOC generates a smaller AVIF preview and, where needed, a blurred version for NSFW content. Still previews preserve recognized embedded ICC profiles, including sRGB, Display P3, Rec. 2020, BT.601 (525- and 625-line), and BT.470 M. Other valid embedded profiles, including Adobe RGB and ProPhoto RGB, are converted to sRGB for the preview. This is a compatibility choice in our current preview pipeline. Colors outside sRGB may change during that conversion, while the gallery original retains its profile.</p>
                    <p>GIFs use a separate preview pipeline. When possible, animated GIFs receive animated AVIF previews; otherwise, they receive a still preview. The animated preview path assumes sRGB rather than preserving and interpreting an embedded GIF profile, so export GIFs in sRGB for predictable results. The original GIF remains unchanged.</p>
                    <p>Previews are resized and compressed, so they may differ slightly from the original even when their color profile is preserved. Your browser and display also affect the final appearance: a screen cannot reproduce colors outside its own gamut.</p>
                </section>
        </div>
    </article>
</main>
