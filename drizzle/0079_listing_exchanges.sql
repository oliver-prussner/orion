-- Exchanges whose companies can hold research, valuations and bear cases (D-166). Which of them Orion reads prices for is in src/core/marketdata/exchanges.ts.
INSERT INTO "exchanges" ("code", "mic", "name", "country", "currency", "time_zone")
VALUES ('OTC', 'OTCM', 'US over-the-counter market', 'US', 'USD', 'America/New_York'),
       ('LSE', 'XLON', 'London Stock Exchange', 'GB', 'GBP', 'Europe/London'),
       ('HKEX', 'XHKG', 'Hong Kong Exchange', 'HK', 'HKD', 'Asia/Hong_Kong'),
       ('TSX', 'XTSE', 'Toronto Stock Exchange', 'CA', 'CAD', 'America/Toronto'),
       ('TSXV', 'XTSX', 'TSX Venture Exchange', 'CA', 'CAD', 'America/Toronto'),
       ('NZX', 'XNZE', 'New Zealand Exchange', 'NZ', 'NZD', 'Pacific/Auckland'),
       ('SGX', 'XSES', 'Singapore Exchange', 'SG', 'SGD', 'Asia/Singapore'),
       ('XETRA', 'XETR', 'Xetra', 'DE', 'EUR', 'Europe/Berlin'),
       ('EURONEXT', 'XPAR', 'Euronext', 'FR', 'EUR', 'Europe/Paris'),
       ('TSE', 'XTKS', 'Tokyo Stock Exchange', 'JP', 'JPY', 'Asia/Tokyo'),
       ('STO', 'XSTO', 'Nasdaq Stockholm', 'SE', 'SEK', 'Europe/Stockholm'),
       ('HEL', 'XHEL', 'Nasdaq Helsinki', 'FI', 'EUR', 'Europe/Helsinki')
ON CONFLICT ("code") DO NOTHING;
