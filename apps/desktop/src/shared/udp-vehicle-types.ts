/** A vehicle heard broadcasting MAVLink on the local network while ArduDeck is not connected. */
export interface UdpVehicleSighting {
  address: string;
  /** The local UDP port it was heard on. */
  port: number;
  sysid: number;
  /** MAV_TYPE from its heartbeat. */
  vehicleType: number;
  /** MAV_AUTOPILOT from its heartbeat. */
  autopilot: number;
  /** Heard from this computer, such as a simulator. */
  local: boolean;
}
