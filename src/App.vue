<script setup lang="ts">
import { Badge } from '@/components/ui/badge'
</script>

<template>
  <main class="grid min-h-dvh place-items-center bg-background px-6 py-12 text-foreground">
    <div class="w-full max-w-lg space-y-4">
      <Badge>Local development</Badge>
      <h1 class="text-4xl font-semibold tracking-tight">Mail Butler</h1>
      <p class="text-muted-foreground">
        The frontend is running. Google sign-in and mailbox connections are not available on this starter screen.
      </p>
    </div>
  </main>
</template>
