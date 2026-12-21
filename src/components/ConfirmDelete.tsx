import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

export function ConfirmDelete({
  label,
  onConfirm,
  disabled,
}: {
  label: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  return armed ? (
    <button
      type="button"
      className="small confirm-delete"
      autoFocus
      disabled={disabled}
      aria-label={"確認" + label}
      onClick={() => {
        setArmed(false);
        onConfirm();
      }}
      onBlur={() => setArmed(false)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          setArmed(false);
        }
      }}
    >
      確認刪除
    </button>
  ) : (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => setArmed(true)}
    >
      <Trash2 size={16} />
    </button>
  );
}
