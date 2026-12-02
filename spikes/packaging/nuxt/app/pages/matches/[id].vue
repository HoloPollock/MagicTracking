<script setup lang="ts">
const route = useRoute();
</script>
<template>
  <p id="match">match {{ route.params.id }}</p>
</template>
