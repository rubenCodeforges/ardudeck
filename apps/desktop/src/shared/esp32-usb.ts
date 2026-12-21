/** USB bridges ESP32 boards ship with; anything else is never probed. */
const ESP_USB_IDS = new Set(['10c4:ea60', '1a86:7523', '1a86:55d4', '1a86:55d3', '303a:1001', '303a:0002']);

export function looksLikeEsp32Port(vendorId?: string, productId?: string): boolean {
  if (!vendorId || !productId) return false;
  return ESP_USB_IDS.has(`${vendorId.toLowerCase()}:${productId.toLowerCase()}`);
}
