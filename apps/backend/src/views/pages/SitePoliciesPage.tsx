import {POLICY_SECTIONS} from '@myoc/ui/site-policies'
import type {CurrentUser} from '../../lib/auth/session'
import {Navbar} from '../components/Navbar'
import {BaseLayout} from '../layouts/BaseLayout'

type SitePoliciesPageProps = {
    currentUser?: CurrentUser | null
    guestInitial: string
    mediaBaseUrl: string
}

export function SitePoliciesPage({currentUser, guestInitial, mediaBaseUrl}: SitePoliciesPageProps) {
    return (
        <BaseLayout mediaBaseUrl={mediaBaseUrl} title="Site Policies | MyOC">
            <Navbar currentUser={currentUser} guestInitial={guestInitial} mediaBaseUrl={mediaBaseUrl} />
            <main class="min-h-[calc(100vh-4rem)] bg-base-100 px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
                <section class="mx-auto max-w-6xl">
                    <div class="border-b border-base-content/10 pb-8">
                        <p class="text-sm font-bold uppercase text-base-content/55">Site Policies</p>
                        <h1 class="font-display mt-4 max-w-4xl text-4xl leading-tight sm:text-5xl">
                            Rules for hosting, sharing, and moderating character media.
                        </h1>
                        <p class="mt-5 max-w-3xl text-base leading-7 text-base-content/70 sm:text-lg sm:leading-8">
                            These policies define what users may upload, how content must be labeled, and how MyOC may respond when content,
                            conduct, or technical behavior creates risk.
                        </p>
                    </div>

                    <div class="divide-y divide-base-content/10">
                        {POLICY_SECTIONS.map((section) => (
                            <section class="grid gap-6 py-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                                <div>
                                    <h2 class="font-display text-3xl leading-tight">{section.title}</h2>
                                </div>
                                <div>
                                    <div class="grid gap-4 text-sm leading-6 text-base-content/70">
                                        {section.body.map((paragraph) => (
                                            <p>{paragraph}</p>
                                        ))}
                                    </div>
                                    <ul class="mt-6 grid gap-3 text-sm leading-6 text-base-content/70">
                                        {section.bullets.map((item) => (
                                            <li class="flex gap-3">
                                                <span aria-hidden="true" class="mt-2 h-1.5 w-1.5 shrink-0 bg-primary"></span>
                                                <span>{item}</span>
                                            </li>
                                        ))}
                                    </ul>
                                    {section.groups ? (
                                        <div class="mt-8 grid gap-6 md:grid-cols-2">
                                            {section.groups.map((group) => (
                                                <div class="border border-base-content/10 p-5">
                                                    <h3 class="text-sm font-bold uppercase tracking-wide">{group.title}</h3>
                                                    <ul class="mt-4 grid gap-3 text-sm leading-6 text-base-content/70">
                                                        {group.items.map((item) => (
                                                            <li class="flex gap-3">
                                                                <span
                                                                    aria-hidden="true"
                                                                    class="mt-2 h-1.5 w-1.5 shrink-0 bg-base-content/35"
                                                                ></span>
                                                                <span>{item}</span>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            ))}
                                        </div>
                                    ) : null}
                                </div>
                            </section>
                        ))}
                    </div>
                </section>
            </main>
        </BaseLayout>
    )
}
