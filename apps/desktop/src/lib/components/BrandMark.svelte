<script lang="ts">
  import appIconUrl from '../../../src-tauri/icons/app-icon.svg?url&no-inline';

  let { size = 28 }: { size?: number } = $props();
</script>

<img src={appIconUrl} width={size} height={size} alt="" />
