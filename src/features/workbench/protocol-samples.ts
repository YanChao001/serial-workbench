export const protocolSamples = {
  midi: "90 3C F8 64 3C 00 E0 00 40",
  rtu: "01 03 00 00 00 02 C4 0B",
  ascii: "3A 30 31 30 33 30 30 30 30 30 30 30 32 46 41 0D 0A",
  tcp: "00 01 00 00 00 06 01 03 00 00 00 02",
  at: ["AT+CREG?", "+CREG: 5", '+CMTI: "SM",3', "+CREG: 2,5", "OK"].join("\n"),
  nmea: [
    "$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47",
    "$GPRMC,123519,A,4807.038,N,01131.000,E,022.4,084.4,230394,003.1,W*6A",
  ].join("\n"),
  slip: "C0 00 DB DC DB DD FF C0",
  dle: "10 02 41 10 10 10 03",
} as const;
