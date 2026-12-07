-- root page 38
CREATE TABLE agent_events (
	id VARCHAR(36) NOT NULL, 
	run_id VARCHAR(16) NOT NULL, 
	event_type VARCHAR(64) NOT NULL, 
	payload_json JSON, 
	timestamp DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(run_id) REFERENCES agent_runs (id)
);

-- root page 32
CREATE TABLE agent_runs (
	id VARCHAR(16) NOT NULL, 
	incident_id VARCHAR(16), 
	agent_id VARCHAR(36), 
	status VARCHAR(14) NOT NULL, 
	started_at DATETIME, 
	completed_at DATETIME, 
	step_count INTEGER NOT NULL, 
	retry_count INTEGER NOT NULL, 
	error_message TEXT, 
	workflow_id VARCHAR(64), 
	PRIMARY KEY (id), 
	FOREIGN KEY(incident_id) REFERENCES incidents (id), 
	FOREIGN KEY(agent_id) REFERENCES agents (id)
);

-- root page 5
CREATE TABLE agents (
	id VARCHAR(36) NOT NULL, 
	name VARCHAR(128) NOT NULL, 
	agent_type VARCHAR(17) NOT NULL, 
	description TEXT, 
	status VARCHAR(8) NOT NULL, 
	permissions_json JSON, 
	capabilities_json JSON, 
	PRIMARY KEY (id), 
	UNIQUE (name)
);

-- root page 36
CREATE TABLE approvals (
	id VARCHAR(16) NOT NULL, 
	incident_id VARCHAR(16) NOT NULL, 
	task_id VARCHAR(16), 
	recommendation_json JSON, 
	reviewer_id VARCHAR(36), 
	status VARCHAR(14) NOT NULL, 
	comment TEXT, 
	version INTEGER NOT NULL, 
	created_at DATETIME NOT NULL, 
	reviewed_at DATETIME, 
	PRIMARY KEY (id), 
	FOREIGN KEY(incident_id) REFERENCES incidents (id), 
	FOREIGN KEY(task_id) REFERENCES tasks (id), 
	FOREIGN KEY(reviewer_id) REFERENCES users (id)
);

-- root page 18
CREATE TABLE assets (
	id VARCHAR(16) NOT NULL, 
	organization_id VARCHAR(36), 
	name VARCHAR(512) NOT NULL, 
	asset_type VARCHAR(12) NOT NULL, 
	district VARCHAR(128), 
	latitude FLOAT, 
	longitude FLOAT, 
	description TEXT, 
	source VARCHAR(64) NOT NULL, 
	is_synthetic BOOLEAN NOT NULL, 
	PRIMARY KEY (id)
);

-- root page 10
CREATE TABLE audit_events (
	id VARCHAR(36) NOT NULL, 
	actor VARCHAR(255) NOT NULL, 
	event_type VARCHAR(64) NOT NULL, 
	entity_type VARCHAR(64) NOT NULL, 
	entity_id VARCHAR(64) NOT NULL, 
	previous_hash VARCHAR(64) NOT NULL, 
	event_hash VARCHAR(64) NOT NULL, 
	payload_json JSON, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id)
);

-- root page 63
CREATE TABLE circuit_breaker_states (
	id VARCHAR(36) NOT NULL, 
	agent_id VARCHAR(64) NOT NULL, 
	state VARCHAR(16) NOT NULL, 
	reason TEXT, 
	trip_count INTEGER NOT NULL, 
	tripped_at DATETIME, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id)
);

-- root page 28
CREATE TABLE document_chunks (
	id VARCHAR(20) NOT NULL, 
	document_id VARCHAR(16) NOT NULL, 
	chunk_index INTEGER NOT NULL, 
	page_number INTEGER, 
	content TEXT NOT NULL, 
	metadata_json JSON, 
	PRIMARY KEY (id), 
	FOREIGN KEY(document_id) REFERENCES documents (id)
);

-- root page 22
CREATE TABLE documents (
	id VARCHAR(16) NOT NULL, 
	organization_id VARCHAR(36), 
	title VARCHAR(512) NOT NULL, 
	file_path VARCHAR(1024) NOT NULL, 
	file_hash VARCHAR(64), 
	file_type VARCHAR(32) NOT NULL, 
	version INTEGER NOT NULL, 
	status VARCHAR(8) NOT NULL, 
	visibility VARCHAR(10) NOT NULL, 
	uploaded_by VARCHAR(36), 
	is_synthetic BOOLEAN NOT NULL, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(uploaded_by) REFERENCES users (id)
);

-- root page 20
CREATE TABLE incidents (
	id VARCHAR(16) NOT NULL, 
	organization_id VARCHAR(36), 
	title VARCHAR(512) NOT NULL, 
	description TEXT NOT NULL, 
	category VARCHAR(13) NOT NULL, 
	severity VARCHAR(8) NOT NULL, 
	status VARCHAR(20) NOT NULL, 
	latitude FLOAT, 
	longitude FLOAT, 
	district VARCHAR(128), 
	language VARCHAR(16) NOT NULL, 
	source VARCHAR(64) NOT NULL, 
	is_synthetic BOOLEAN NOT NULL, 
	created_by VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(created_by) REFERENCES users (id)
);

-- root page 34
CREATE TABLE risk_assessments (
	id VARCHAR(16) NOT NULL, 
	incident_id VARCHAR(16) NOT NULL, 
	score FLOAT NOT NULL, 
	risk_level VARCHAR(8) NOT NULL, 
	model_version VARCHAR(32), 
	factors_json JSON, 
	missing_factors_json JSON, 
	limitations_json JSON, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(incident_id) REFERENCES incidents (id)
);

-- root page 8
CREATE TABLE security_events (
	id VARCHAR(36) NOT NULL, 
	actor_id VARCHAR(36), 
	agent_id VARCHAR(36), 
	threat_type VARCHAR(64) NOT NULL, 
	severity VARCHAR(8) NOT NULL, 
	action VARCHAR(10) NOT NULL, 
	input_hash VARCHAR(64), 
	metadata_json JSON, 
	timestamp DATETIME NOT NULL, 
	PRIMARY KEY (id)
);

-- root page 13
CREATE TABLE station_observations (
	id VARCHAR(36) NOT NULL, 
	station_id VARCHAR(64) NOT NULL, 
	station_name VARCHAR(128) NOT NULL, 
	district VARCHAR(128) NOT NULL, 
	level FLOAT NOT NULL, 
	unit VARCHAR(16) NOT NULL, 
	danger_level FLOAT, 
	recorded_at DATETIME NOT NULL, 
	source VARCHAR(64) NOT NULL, 
	is_synthetic BOOLEAN NOT NULL, "latitude" FLOAT, "longitude" FLOAT, 
	PRIMARY KEY (id)
);

-- root page 30
CREATE TABLE tasks (
	id VARCHAR(16) NOT NULL, 
	incident_id VARCHAR(16) NOT NULL, 
	parent_task_id VARCHAR(16), 
	title VARCHAR(512) NOT NULL, 
	description TEXT, 
	priority VARCHAR(8) NOT NULL, 
	assigned_agent_id VARCHAR(36), 
	assigned_team_id VARCHAR(36), 
	status VARCHAR(11) NOT NULL, 
	dependencies JSON, 
	created_at DATETIME NOT NULL, 
	completed_at DATETIME, 
	PRIMARY KEY (id), 
	FOREIGN KEY(incident_id) REFERENCES incidents (id), 
	FOREIGN KEY(parent_task_id) REFERENCES tasks (id), 
	FOREIGN KEY(assigned_agent_id) REFERENCES agents (id), 
	FOREIGN KEY(assigned_team_id) REFERENCES teams (id)
);

-- root page 26
CREATE TABLE team_skills (
	id VARCHAR(36) NOT NULL, 
	team_id VARCHAR(36) NOT NULL, 
	skill VARCHAR(128) NOT NULL, 
	proficiency FLOAT NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(team_id) REFERENCES teams (id)
);

-- root page 16
CREATE TABLE teams (
	id VARCHAR(36) NOT NULL, 
	organization_id VARCHAR(36), 
	name VARCHAR(255) NOT NULL, 
	district VARCHAR(128), 
	zone VARCHAR(128), 
	status VARCHAR(11) NOT NULL, 
	PRIMARY KEY (id)
);

-- root page 2
CREATE TABLE users (
	id VARCHAR(36) NOT NULL, 
	email VARCHAR(255) NOT NULL, 
	password_hash VARCHAR(255) NOT NULL, 
	full_name VARCHAR(255) NOT NULL, 
	role VARCHAR(17) NOT NULL, 
	is_active BOOLEAN NOT NULL, 
	organization_id VARCHAR(36), 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id)
);