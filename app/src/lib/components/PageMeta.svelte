<script lang="ts">
  // A page's own title and description, for the tab, for search results and for a shared link.
  // The address tags every page shares (canonical, og:url, og:image) are the layout's.
  let { title, description }: { title: string; description?: string } = $props();
</script>

<svelte:head>
  <title>{title}</title>
  <meta property="og:title" content={title} />
  {#if description}
    <meta name="description" content={description} />
    <meta property="og:description" content={description} />
  {/if}
</svelte:head>
