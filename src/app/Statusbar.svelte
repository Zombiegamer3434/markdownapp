<script lang="ts">
  import { charCount, wordCount, zoomHint } from './stores';
</script>

<footer class="statusbar">
  <span>{$wordCount} words</span>
  <span>{$charCount} chars</span>
  {#if $zoomHint}
    <span>{$zoomHint}</span>
  {/if}
</footer>
