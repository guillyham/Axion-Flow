-- Real day justifications replace the Eu placeholder; they never change worked hours.
CREATE TABLE IF NOT EXISTS time_day_justifications (
  company_id char(26) NOT NULL,
  user_id char(26) NOT NULL,
  worked_on date NOT NULL,
  reason varchar(120) NULL,
  details varchar(2000) NOT NULL,
  created_at datetime(3) NOT NULL,
  updated_at datetime(3) NOT NULL,
  PRIMARY KEY (user_id, worked_on),
  CONSTRAINT time_day_justifications_user_fk FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT time_day_justifications_company_fk FOREIGN KEY (company_id) REFERENCES companies(id)
);--> statement-breakpoint
CREATE OR REPLACE VIEW report_time_day_justifications AS
SELECT person.name AS person_name, explanation.worked_on,
  explanation.reason, explanation.details,
  explanation.user_id, explanation.company_id
FROM time_day_justifications explanation
JOIN users person ON person.id = explanation.user_id;
