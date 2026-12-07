import type { ComponentProps } from 'react';
import { HelperText } from 'react-native-paper';

/**
 * Підказка чи помилка під полем (правило Марії, 2026-12-07): проміжок між полями завжди однаковий,
 * тому в підказки немає нижнього відступу — після неї лишається лише загальний проміжок форми.
 * Без тексту не рендеримо зовсім: порожнього місця під полем не лишаємо.
 */
export function FieldHint({ style, ...props }: ComponentProps<typeof HelperText>) {
  return <HelperText {...props} style={[{ paddingBottom: 0 }, style]} />;
}
