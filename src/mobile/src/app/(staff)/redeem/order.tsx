import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { pickupService } from '../../../data/services';
import { useOrders } from '../../../features/orders/OrdersProvider';
import { OrderScreen } from '../../../features/pickup/OrderScreen';
import { pickupSession } from '../../../features/pickup/session';

export default function RedeemOrder() {
  const router = useRouter();
  const [pickupRef] = useState(() => pickupSession.ref());
  const { refresh } = useOrders();
  if (!pickupRef) return <Redirect href="/pickup" />;
  return (
    <OrderScreen
      service={pickupService}
      pickupRef={pickupRef}
      onIssued={(r) => {
        pickupSession.setRedemption(r);
        // Видане замовлення одразу зникає зі списку «Очікують видачі», не чекаючи наступного опитування.
        void refresh();
        router.replace('/redeem/done');
      }}
      onClose={() => router.dismissTo('/pickup')}
      onScan={() => router.dismissTo('/pickup')}
      onManual={() => router.replace('/redeem/code')}
    />
  );
}
