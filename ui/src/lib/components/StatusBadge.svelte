<script lang="ts">
  type Variant = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

  interface Props {
    label: string;
    variant?: Variant;
  }

  let { label, variant = 'neutral' }: Props = $props();

  const variantClasses = {
    neutral: 'text-text-secondary bg-elevated',
    success: 'text-success bg-success-bg border-success-border',
    warning: 'text-warning bg-warning-bg border-warning-border',
    danger: 'text-danger bg-danger-bg border-danger-border',
    info: 'text-info bg-info-bg border-info-border'
  };
</script>

<span class="inline-flex items-center border border-border-subtle rounded-soft px-[6px] py-[2px] text-[11px] font-label font-semibold tracking-[0.05em] uppercase whitespace-nowrap {variantClasses[variant]}">
  {label}
</span>
