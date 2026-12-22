import type { RecognitionItem } from '../../../data/recognition';
import { surprisePrefill } from '../surprisePrefill';

const item = (id: string, review_status: RecognitionItem['review_status'], menu_item_id: string | null): RecognitionItem => ({
  id, position: 1, name: id, quantity: 1, confidence: 0.9, review_status, lot_id: null, menu_item_id,
});

describe('surprisePrefill (TC-6.2 – TC-6.6, PRD 4.13.5, 4.14.3)', () => {
  it('галочка — упевнені й підтверджені з меню; запропоновані — невпевнені з меню; решти немає', () => {
    const result = surprisePrefill([
      item('a', 'auto_accepted', 'm1'),
      item('b', 'accepted', 'm2'),
      item('c', 'pending_review', 'm3'),
      item('d', 'pending_review', null),
      item('e', 'rejected', 'm4'),
      item('f', 'auto_accepted', null),
    ]);
    expect(result).toEqual({ checked: ['m1', 'm2'], suggested: ['m3'] });
  });

  it('та сама позиція меню двічі — один раз; уже позначена не пропонується вдруге', () => {
    expect(surprisePrefill([item('a', 'auto_accepted', 'm1'), item('b', 'accepted', 'm1'), item('c', 'pending_review', 'm1')])).toEqual({ checked: ['m1'], suggested: [] });
  });

  it('жодна страва не звʼязана з меню — порожній вибір', () => {
    expect(surprisePrefill([item('a', 'auto_accepted', null)])).toEqual({ checked: [], suggested: [] });
  });
});
