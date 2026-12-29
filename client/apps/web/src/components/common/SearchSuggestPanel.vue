<script setup lang="ts">
/**
 * 搜索联想词浮层（普通端 / TV 搜索页共用）。
 *
 * 只负责内容与自身外观，定位由使用它的容器决定（页面上悬浮在搜索栏下方，
 * TV 内置键盘打开时悬浮在键盘作用域上方）。所有颜色/圆角/阴影走 tokens.css
 * 的设计变量，跟随主题与换肤；老内核（Chromium 66）不依赖 backdrop-filter，
 * 由 .glass-panel 的 0.82 底色兜底。
 */
defineProps<{
  items: string[]
  loading?: boolean
}>()
const emit = defineEmits<{
  (e: 'pick', value: string): void
}>()
</script>

<template>
  <div class="search-suggest-panel glass-panel" data-tv-suggest role="listbox" aria-label="搜索联想词">
    <div v-if="loading && !items.length" class="ss-loading">正在联想…</div>
    <button
      v-for="s in items"
      :key="s"
      type="button"
      class="ss-item"
      :title="s"
      @click="emit('pick', s)"
    >
      <svg
        class="ss-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <span class="ss-text">{{ s }}</span>
    </button>
  </div>
</template>

<style scoped>
.search-suggest-panel {
  width: 100%;
  box-sizing: border-box;
  max-height: 50vh;
  overflow-y: auto;
  padding: 6px;
  border-radius: var(--radius-panel, 18px);
  /* 浮层压在海报/热播榜上，必须能看清当前选中项 */
  color: var(--color-ink, #fff);
}
.ss-loading {
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.3;
  color: var(--color-ink-3, #7a8095);
}
.ss-item {
  display: flex;
  align-items: center;
  width: 100%;
  box-sizing: border-box;
  min-height: 40px;
  margin: 0;
  padding: 0 12px;
  border: 0;
  border-radius: var(--radius-md, 10px);
  background: transparent;
  color: var(--color-ink-2, #b8bdcc);
  font-family: inherit;
  font-size: 0.875rem;
  line-height: 1.2;
  text-align: left;
  cursor: pointer;
}
.ss-item + .ss-item {
  margin-top: 2px;
}
.ss-item:hover,
.ss-item:active {
  background: var(--color-card-hover, rgba(255, 255, 255, 0.085));
  color: var(--color-ink, #fff);
}
.ss-icon {
  flex: 0 0 auto;
  width: 15px;
  height: 15px;
  margin-right: 10px;
  color: var(--color-ink-3, #7a8095);
}
.ss-text {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>