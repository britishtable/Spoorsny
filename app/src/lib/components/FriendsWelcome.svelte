<script lang="ts">
  /** Friends, to someone signed out: what it gives them, and the two ways in. Every line must stay true to the privacy page. */
  import { base } from '$app/paths';
</script>

<section class="welcome" aria-labelledby="welcome-title">
  <h2 id="welcome-title">Hike with friends</h2>
  <ul class="ks-group">
    <li>See where your friends have walked.</li>
    <li>Say well done, and leave a comment.</li>
    <li>You choose who sees each hike: just you, your friends, or everyone.</li>
  </ul>
  <a class="ks-btn ks-btn-primary ks-btn-wide" href="{base}/account">Sign in</a>
  <a class="ks-btn ks-btn-wide" href="{base}/account?create">Create an account</a>
</section>

<style>
  .welcome { display: grid; gap: 0.75rem; }
  h2 { margin: 0; font-size: var(--ks-text-lg); line-height: 1.25; }
  li { line-height: 1.4; }
</style>
