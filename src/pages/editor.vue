<script setup lang="ts">
import EditorScreen from '@/components/features/editor/EditorScreen.vue'
import { usePdfStore } from '@/stores/pdf'

defineOptions({ name: 'editor' })

const pdf = usePdfStore()
</script>

<route lang="json">
{ "name": "editor" }
</route>

<template>
  <!-- Opening another PDF from here starts a fresh screen: scroll position, panels
       and measurements all belong to one document. -->
  <EditorScreen :key="pdf.documentId" />
</template>
