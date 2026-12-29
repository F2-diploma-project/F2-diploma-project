import { Redirect, useIsFocused, useRouter } from "expo-router";
import { useAuth } from "../../../data/auth";
import {
  fiscalService,
  posService,
  profileService,
  staffService,
  offlineQueue,
  offlineSync,
} from "../../../data/services";
import { useSignOutGuard } from "../../../features/offline/useSignOutGuard";
import { ProfileScreen } from "../../../features/profile/ProfileScreen";

/** «Ще» адміністратора — «Налаштування». */
export default function AdminSettings() {
  const router = useRouter();
  const { session, signOut } = useAuth();
  // Вийти з невідправленими видачами без звʼязку не можна (PRD 8, FR-8.20).
  const guard = useSignOutGuard(signOut, {
    queue: offlineQueue,
    sendNow: () => void offlineSync.run(),
  });
  const focused = useIsFocused();
  if (session?.role !== "admin") return <Redirect href="/lots" />;
  return (
    <>
      <ProfileScreen
        key={focused ? "focused" : "blurred"}
        variant="admin"
        login={session.login}
        service={profileService}
        posService={posService}
        fiscalService={fiscalService}
        staffService={staffService}
        onStaff={() => router.push("/settings/staff")}
        onPos={() => router.push("/pos")}
        onFiscal={() => router.push("/settings/fiscal")}
        onPricing={() => router.push("/settings/pricing")}
        onClosingDiscount={() => router.push("/settings/closing-discount")}
        onNotifications={() => router.push("/settings/notifications")}
        onHelp={() => router.push("/settings/help")}
        onSignOut={guard.onSignOut}
        networkPoint={
          session.owner
            ? {
                name: session.owner.venueName ?? "",
                onSwitch: () => router.push("/switch-venue"),
              }
            : undefined
        }
      />
      {guard.dialog}
    </>
  );
}
