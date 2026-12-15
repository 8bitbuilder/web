#include <Servo.h>

const byte SERVO_PIN = 9;

const int DEFAULT_LEFT_ANGLE = 180;   // apple
const int DEFAULT_CENTER_ANGLE = 90;  // neutral
const int DEFAULT_RIGHT_ANGLE = 0;    // strawberry

const unsigned long SORT_HOLD_MS = 600;
const int RETURN_STEP_DELAY_MS = 5;

Servo sorterServo;

int leftAngle = DEFAULT_LEFT_ANGLE;
int centerAngle = DEFAULT_CENTER_ANGLE;
int rightAngle = DEFAULT_RIGHT_ANGLE;
int currentAngle = DEFAULT_CENTER_ANGLE;

bool isNumeric(const String &text) {
  if (text.length() == 0) {
    return false;
  }

  for (unsigned int i = 0; i < text.length(); i++) {
    if (!isDigit(text.charAt(i))) {
      return false;
    }
  }

  return true;
}

bool isValidAngle(int angle) {
  return angle >= 0 && angle <= 180;
}

void moveDirect(int angle) {
  sorterServo.write(angle);
  currentAngle = angle;
}

void sweepTo(int targetAngle) {
  if (targetAngle == currentAngle) {
    sorterServo.write(targetAngle);
    return;
  }

  int step = targetAngle > currentAngle ? 1 : -1;
  for (int pos = currentAngle; pos != targetAngle; pos += step) {
    sorterServo.write(pos);
    delay(RETURN_STEP_DELAY_MS);
  }

  moveDirect(targetAngle);
}

void reportMove(const char *message, int angle) {
  Serial.print(message);
  Serial.print(": ");
  Serial.print(angle);
  Serial.println(" degrees");
}

void centerServo() {
  sweepTo(centerAngle);
  reportMove("Centered", centerAngle);
}

void sortTo(int targetAngle, const char *sideName) {
  moveDirect(targetAngle);
  delay(SORT_HOLD_MS);
  sweepTo(centerAngle);

  Serial.print("Sorted ");
  Serial.print(sideName);
  Serial.print(" and returned to ");
  Serial.print(centerAngle);
  Serial.println(" degrees");
}

void handlePositionCommand(const String &position, int angle) {
  if (!isValidAngle(angle)) {
    Serial.println("Ignored out-of-range angle");
    return;
  }

  if (position == "left") {
    leftAngle = angle;
    sortTo(leftAngle, "left");
    return;
  }

  if (position == "right") {
    rightAngle = angle;
    sortTo(rightAngle, "right");
    return;
  }

  if (position == "center") {
    centerAngle = angle;
    centerServo();
    return;
  }

  Serial.print("Ignored unknown position: ");
  Serial.println(position);
}

void handleNumericCommand(int angle) {
  if (!isValidAngle(angle)) {
    Serial.println("Ignored out-of-range angle");
    return;
  }

  if (angle == leftAngle) {
    sortTo(leftAngle, "left");
    return;
  }

  if (angle == rightAngle) {
    sortTo(rightAngle, "right");
    return;
  }

  if (angle == centerAngle) {
    centerServo();
    return;
  }

  moveDirect(angle);
  reportMove("Moved to", angle);
}

void handleTextCommand(String command) {
  command.trim();
  command.toLowerCase();

  if (command.length() == 0) {
    return;
  }

  if (command == "apple" || command == "green apple" || command == "right") {
    sortTo(rightAngle, "right");
    return;
  }

  if (command == "strawberry" || command == "berry" || command == "straw" || command == "left") {
    sortTo(leftAngle, "left");
    return;
  }

  if (command == "center" || command == "neutral") {
    centerServo();
    return;
  }

  int separatorIndex = command.indexOf(':');
  if (separatorIndex >= 0) {
    String position = command.substring(0, separatorIndex);
    String angleText = command.substring(separatorIndex + 1);
    position.trim();
    angleText.trim();

    if (!isNumeric(angleText)) {
      Serial.println("Ignored invalid angle");
      return;
    }

    handlePositionCommand(position, angleText.toInt());
    return;
  }

  if (isNumeric(command)) {
    handleNumericCommand(command.toInt());
    return;
  }

  Serial.print("Ignored command: ");
  Serial.println(command);
}

void handleLegacySorterByte(int commandByte) {
  if (commandByte == 1) {
    sortTo(rightAngle, "right");
    return;
  }

  if (commandByte == 2) {
    sortTo(leftAngle, "left");
    return;
  }
}

void discardPendingInput() {
  while (Serial.available() > 0) {
    Serial.read();
  }
}

void setup() {
  Serial.begin(9600);
  Serial.setTimeout(50);

  sorterServo.attach(SERVO_PIN);
  moveDirect(centerAngle);

  Serial.println("Tiny Sorter serial sketch ready.");
}

void loop() {
  if (Serial.available() == 0) {
    return;
  }

  int firstByte = Serial.peek();
  if (firstByte == 1 || firstByte == 2) {
    int legacyCommand = Serial.read();
    discardPendingInput();
    handleLegacySorterByte(legacyCommand);
    return;
  }

  String command = Serial.readStringUntil('\n');
  handleTextCommand(command);
}
