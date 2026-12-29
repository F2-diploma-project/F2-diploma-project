import { Redirect, useIsFocused, useRouter } from "expo-router";
import { useAuth } from "../../../data/auth";
import {
  profileService,
  offlineQueue,
  offlineSync,
} from "../../../data/services";
import { useSignOutGuard } from "../../../features/offline/useSignOutGuard";
import { ProfileScreen } from "../../../features/profile/ProfileScreen";

export default function CashierProfile() {
  const router = useRouter();
  const { session, signOut } = useAuth();
  // Вийти з невідправленими видачами без звʼязку не можна (PRD 8, FR-8.20).
  const guard = useSignOutGuard(signOut, {
    queue: offlineQueue,
    sendNow: () => void offlineSync.run(),
  });
  const focused = useIsFocused();
  if (!session) return null;
  if (session.role === "admin") return <Redirect href="/more" />;
  return (
    <>
      <ProfileScreen
        // Повернення на вкладку перечитує підсумок дня.
        key={focused ? "focused" : "blurred"}
        login={session.login}
        service={profileService}
        onNotifications={() => router.push("/settings/notifications")}
        onHelp={() => router.push("/settings/help")}
        onSignOut={guard.onSignOut}
      />
      {guard.dialog}
    </>
  );
}
