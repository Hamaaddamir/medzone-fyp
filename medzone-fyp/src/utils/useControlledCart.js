import { useEffect, useMemo, useState } from 'react';
import medicineService from '../services/medicine.service';

/**
 * Which cart lines are controlled substances right now.
 *
 * The flag stored on a cart line was true when the item was added, but a pharmacy
 * can flag a medicine as controlled afterwards, so the cart re-reads each
 * medicine's current flag. A fresh answer wins over the stored one; if the lookup
 * fails the stored flag is all there is. Controlled substances cannot be bought
 * online, so the cart and checkout use this to refuse them (the server refuses
 * them too).
 *
 * @param {Array<{medicineId: string, isControlledDrug?: boolean}>} items
 * @returns {Set<string>} medicine ids of the controlled lines
 */
export default function useControlledCart(items) {
  const [fresh, setFresh] = useState({});
  const key = items.map((i) => i.medicineId).join(',');

  useEffect(() => {
    if (!key) return undefined;
    let ignore = false;
    Promise.all(
      key.split(',').map((id) =>
        medicineService.getMedicineById(id)
          .then((res) => [id, !!res?.data?.isControlledDrug])
          .catch(() => null)
      )
    ).then((rows) => {
      if (!ignore) setFresh(Object.fromEntries(rows.filter(Boolean)));
    });
    return () => { ignore = true; };
  }, [key]);

  return useMemo(
    () => new Set(items.filter((i) => (fresh[i.medicineId] ?? i.isControlledDrug)).map((i) => i.medicineId)),
    [items, fresh]
  );
}
