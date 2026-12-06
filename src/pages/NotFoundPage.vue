<template>
  <h1 class="mt-page-title">Page not found</h1>
  <p class="mt-help">Check the address, or go back to logging.</p>
  <RouterLink class="mt-button mt-button--primary mt-button--block" :to="{ name: 'logger' }"
    >Log a match</RouterLink
  >
</template>
