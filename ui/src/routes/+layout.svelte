<script lang="ts">
  import favicon from "$lib/assets/favicon.svg";
  import "../app.css";
  import { page } from "$app/state";

  let { children } = $props();

  const navItems = [
    { href: "/", label: "Dashboard" },
    { href: "/positions", label: "Position" },
    { href: "/markets", label: "Market" },
    { href: "/whales", label: "Whale Wallet" },
    { href: "/execution", label: "System Status" },
    { href: "/audit", label: "Shadow Audit" },
    { href: "/logs", label: "Log Activity" },
    { href: "/manage-queue", label: "Manage Queue" },
    { href: "/rollout", label: "Runtime Control" },
    { href: "/accounts", label: "Akun Setting" },
  ];

  function isActive(href: string, pathname: string): boolean {
    if (href === "/") {
      return pathname === "/";
    }
    return pathname.startsWith(href);
  }

  function getCurrentTitle(pathname: string): string {
    const match = navItems.find((item) => isActive(item.href, pathname));
    return match?.label || "Dashboard";
  }
</script>

<svelte:head>
  <link rel="icon" href={favicon} />
  <title>Polymarket Ops Dashboard</title>
</svelte:head>

<div class="min-h-screen grid grid-cols-1 md:grid-cols-[240px_1fr] bg-canvas">
  <aside class="border-b md:border-b-0 md:border-r border-border-subtle p-4 bg-surface">
    <div class="flex gap-3 items-center mb-6">
      <div class="w-8 h-8 grid place-items-center rounded-soft bg-accent-primary text-accent-text font-display font-bold">P</div>
      <div>
        <h1 class="m-0 text-[16px] text-text-primary">Polymarket BI</h1>
        <p class="mt-1 mb-0 text-text-secondary font-label text-[12px]">Express + SvelteKit</p>
      </div>
    </div>
    <nav class="grid grid-cols-2 md:grid-cols-1 gap-1">
      {#each navItems as item}
        <a
          href={item.href}
          class="no-underline px-3 py-2 border border-transparent rounded-soft text-text-secondary font-label text-[13px] transition-all duration-150 ease-in-out hover:bg-elevated hover:text-text-primary {isActive(
            item.href,
            page.url.pathname,
          )
            ? "bg-highest !text-text-primary font-semibold relative before:content-[''] before:absolute before:left-[-1px] before:top-1 before:bottom-1 before:w-[2px] before:bg-accent-primary before:rounded-[2px]"
            : ''}"
        >
          {item.label}
        </a>
      {/each}
    </nav>
  </aside>

  <div class="min-w-0 grid grid-rows-[auto_1fr]">
    <header class="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 md:px-8 md:pt-6 md:pb-4">
      <div>
        <p class="m-0 font-label text-[12px] tracking-[0.04em] uppercase text-text-muted pb-2">Business Analytics Dashboard</p>
        <h2 class="mt-1 mb-0 text-[24px] text-text-primary">{getCurrentTitle(page.url.pathname)}</h2>
      </div>
      <div class="flex items-center gap-3">
        <span class="border border-border-subtle rounded-soft px-3 py-1.5 text-text-secondary bg-surface font-label text-[12px]"
          >Production View</span
        >
      </div>
    </header>

    <main class="min-w-0 px-4 pb-8 md:px-8 md:pb-8 overflow-auto">
      {#if children}
        {@render children()}
      {:else}
        <div class="flex items-center justify-center h-full text-text-muted">
          <p>No content available</p>
        </div>
      {/if}
    </main>
  </div>
</div>
