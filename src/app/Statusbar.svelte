<script lang="ts">
  import { charCount, wordCount } from './stores';
</script>

<footer class="statusbar">
  <span>{$wordCount} words</span>
  <span>{$charCount} chars</span>
</footer>
