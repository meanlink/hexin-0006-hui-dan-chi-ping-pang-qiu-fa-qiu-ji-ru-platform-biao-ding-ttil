CREATE TABLE IF NOT EXISTS handover_sessions (
    code VARCHAR(24) PRIMARY KEY,
    profile_code VARCHAR(20) NOT NULL,
    label VARCHAR(80) NOT NULL,
    baseline_x DOUBLE NOT NULL,
    baseline_y DOUBLE NOT NULL,
    started_by VARCHAR(150) NOT NULL,
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (profile_code) REFERENCES dial_profiles(code)
);

CREATE TABLE IF NOT EXISTS landing_throws (
    code VARCHAR(24) PRIMARY KEY,
    session_code VARCHAR(24) NOT NULL,
    ball_no INT NOT NULL CHECK (ball_no BETWEEN 1 AND 999),
    observed_x DOUBLE NOT NULL CHECK (observed_x BETWEEN -20 AND 170),
    observed_y DOUBLE NOT NULL CHECK (observed_y BETWEEN -100 AND 100),
    entered_late BOOLEAN NOT NULL DEFAULT FALSE,
    confirmed_at TIMESTAMP NULL,
    confirmed_by VARCHAR(150),
    recorded_by VARCHAR(150) NOT NULL,
    recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (session_code, ball_no),
    FOREIGN KEY (session_code) REFERENCES handover_sessions(code)
);

CREATE TABLE IF NOT EXISTS landing_confirmations (
    code VARCHAR(24) PRIMARY KEY,
    session_code VARCHAR(24) NOT NULL,
    actor VARCHAR(150) NOT NULL,
    confirmed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_code) REFERENCES handover_sessions(code)
);

CREATE TABLE IF NOT EXISTS landing_confirmation_balls (
    confirmation_code VARCHAR(24) NOT NULL,
    observation_code VARCHAR(24) NOT NULL,
    ball_no INT NOT NULL,
    PRIMARY KEY (confirmation_code, observation_code),
    FOREIGN KEY (confirmation_code) REFERENCES landing_confirmations(code),
    FOREIGN KEY (observation_code) REFERENCES landing_throws(code)
);
