<!-- A field's error line with the alert icon (mockup 31). The id ties it to the field. -->
<template>
  <p class="mt-error">
    <svg class="mt-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5M12 16.5v.01" />
    </svg>
    <slot />
  </p>
</template>
