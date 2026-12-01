export function SistecreditoMark({
  className,
}: {
  className?: string;
}) {
  return (
    <span className={`sistecredito-mark ${className ?? ""}`} aria-hidden>
      <img src="/pay/sistecredito.png" alt="" width={191} height={28} />
    </span>
  );
}
