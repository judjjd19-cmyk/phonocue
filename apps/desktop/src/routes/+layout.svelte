<script lang="ts">
  import '../app.css';
  import { provideLanguage } from '@phonia/ui';

  provideLanguage();

  let { children } = $props();
</script>

{@render children()}
