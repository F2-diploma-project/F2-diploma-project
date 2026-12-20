/**
 * Адреса за точкою на мапі й точка за адресою (рішення Марії, 2026-12-18): вбудований геокодер телефона через
 * expo-location — без ключів і оплати. Збій не блокує форму: адресу можна ввести вручну.
 */
import * as Location from 'expo-location';

export interface Place {
  address: string;
  /** Пояс IANA, коли геокодер його знає (iOS). */
  timezone: string | null;
}

export async function placeFromPoint(latitude: number, longitude: number): Promise<Place | null> {
  try {
    const [found] = await Location.reverseGeocodeAsync({ latitude, longitude });
    if (!found) return null;
    const street = [found.street, found.streetNumber].filter(Boolean).join(', ');
    const address = [street || found.name, found.city ?? found.subregion].filter(Boolean).join(', ');
    return address ? { address, timezone: found.timezone ?? null } : null;
  } catch {
    return null;
  }
}

export async function pointFromAddress(address: string): Promise<{ latitude: number; longitude: number } | null> {
  try {
    const [found] = await Location.geocodeAsync(address);
    return found ? { latitude: found.latitude, longitude: found.longitude } : null;
  } catch {
    return null;
  }
}
