import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useTutorialProgress } from "../../hooks/useTutorialProgress";
import "./hud.css";

/**
 * Bottom-centre onboarding hint. Copy reflects ACTUAL controls only — never
 * claims F-interaction (which is not implemented). Lowers its visual weight
 * after a delay but never auto-dismisses; manual dismiss persists.
 */
export function TutorialHint() {
  const { t } = useTranslation();
  const { dismissed, hasControlledCharacter, dismiss } = useTutorialProgress();
  const [faded, setFaded] = useState(false);

  useEffect(() => {
    setFaded(false);
    const id = setTimeout(() => setFaded(true), 11000);
    return () => clearTimeout(id);
  }, [hasControlledCharacter]);

  if (dismissed) return null;

  const hints = hasControlledCharacter
    ? [t("ui.tutorial.move"), t("ui.tutorial.pathfind"), t("ui.tutorial.release")]
    : [t("ui.tutorial.possess"), t("ui.tutorial.move"), t("ui.tutorial.pathfind")];

  return (
    <div className={`wx-tut${faded ? " wx-tut--faded" : ""}`} role="note">
      <div className="wx-tut__hints">
        {hints.map((h, i) => (
          <span key={i} className="wx-tut__chip">
            {h}
          </span>
        ))}
      </div>
      <button
        type="button"
        className="wx-tut__close"
        aria-label={t("ui.tutorial.dismiss")}
        onClick={dismiss}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}
