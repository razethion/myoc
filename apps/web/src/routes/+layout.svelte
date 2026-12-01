<script lang="ts">
import Navbar from '#lib/components/Navbar.svelte'
import '@myoc/ui/app.css'
import type {LayoutProps} from './$types'

let {data, children}: LayoutProps = $props()
</script>

<Navbar shell={data.navbar} />
{@render children()}
