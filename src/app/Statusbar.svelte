<script lang="ts">
  import { charCount, statusMessage, wordCount, zoomHint } from './stores';
</script>

<footer class="statusbar">
  <span>{$wordCount} words</span>
  <span>{$charCount} chars</span>
  {#if $zoomHint}
    <span>{$zoomHint}</span>
  {/if}
  {#if $statusMessage}
    <span class:error={$statusMessage.error}>{$statusMessage.text}</span>
  {/if}
</footer>

<style>
  /* Only error text is tinted; ordinary notices stay muted. */
  .error {
    color: #d94f4f;
  }
</style>
