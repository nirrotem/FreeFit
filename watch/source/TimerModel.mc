import Toybox.Lang;

//! What the phone's timer is doing: a sequence of steps (a rest is one step; work and rest rounds
//! are many) and the moment it started. Pure arithmetic, no clock and no screen of its own, so it
//! can be tested; src/domain/watchMessages.ts on the phone builds the message it reads. A rest
//! that follows a set ticked on the watch starts right here (startHere), without the phone; the
//! phone's own message about it, when that comes, carries the same start and changes nothing.
//!
//! Moments are values of System.getTimer(): milliseconds in 32 bits, which wrap around after some
//! weeks. Differences between two of them stay right across the wrap.
class TimerModel {
    enum Phase {
        PHASE_IDLE,
        PHASE_RUNNING,
        PHASE_DONE,
    }

    enum Change {
        CHANGE_NONE,
        //! A timer started, or was joined part-way.
        CHANGE_STARTED,
        CHANGE_STOPPED,
        //! The message is from a newer FreeFit than this watch app understands.
        CHANGE_TOO_NEW,
    }

    enum Event {
        EVENT_NONE,
        //! One step gave way to the next.
        EVENT_STEP,
        //! The whole timer ran out.
        EVENT_FINISHED,
    }

    enum Kind {
        KIND_SINGLE,
        KIND_WORK,
        KIND_REST,
    }

    static const PROTOCOL = 1;
    //! A step that ended longer ago than this is not announced: the moment has passed.
    static const LATE_MS = 3000;

    var phase as Phase = PHASE_IDLE;
    //! What the whole sequence is, or "".
    var name as String = "";
    //! What to say once it is over.
    var doneText as String = "";
    //! The step being counted.
    var index as Number = 0;
    //! It is the rest between two sets.
    var rest as Boolean = false;
    //! It is a timed set's own clock: that set, as WorkoutModel knows it. 0 when it isn't.
    var set as Number = 0;
    //! It was started on the watch, by startHere.
    var local as Boolean = false;

    //! [seconds, kind, buzz when it ends, label] each.
    private var _steps as Array<Array> = [] as Array<Array>;
    private var _startedAt as Number = 0;
    //! When the phone says it started; tells a repeated message from a new timer.
    private var _at as Number = -1;
    private var _ms as Number = -1;

    function initialize() {
    }

    //! Take a message from the phone. nowSeconds is the time of day in seconds since 1970.
    function accept(data as Object?, nowSeconds as Number, nowTimer as Number) as Change {
        if (!(data instanceof Dictionary)) {
            return CHANGE_NONE;
        }
        var message = data as Dictionary;
        var version = message["v"];
        if (!(version instanceof Number)) {
            return CHANGE_NONE;
        }
        if ((version as Number) > PROTOCOL) {
            return CHANGE_TOO_NEW;
        }
        if (message["stop"] != null) {
            // The phone also answers "nothing is running" this way: what just finished stays up.
            if (phase != PHASE_RUNNING) {
                return CHANGE_NONE;
            }
            // About an earlier timer: this one started on the watch in the meantime.
            var stoppedAt = message["at"];
            if (stoppedAt instanceof Number ? (stoppedAt as Number) < _at : local) {
                return CHANGE_NONE;
            }
            stop();
            return CHANGE_STOPPED;
        }

        var at = message["at"];
        var ms = message["ms"];
        var steps = message["steps"];
        if (!(at instanceof Number) || !(ms instanceof Number) || !(steps instanceof Array)) {
            return CHANGE_NONE;
        }
        var total = 0;
        for (var i = 0; i < steps.size(); i++) {
            total += (steps[i] as Array)[0] as Number;
        }
        // The same timer again; the phone may still know better how long it is.
        if (phase != PHASE_IDLE && at == _at && ms == _ms && total == totalSeconds()) {
            return CHANGE_NONE;
        }
        // An old message, repeated: something newer is already counting.
        if (phase == PHASE_RUNNING && (at as Number) < _at) {
            return CHANGE_NONE;
        }
        // In seconds first: a message that waited for days would overflow in milliseconds.
        var agoSeconds = nowSeconds - at;
        if (agoSeconds >= total) {
            return CHANGE_NONE;
        }
        // The time of day has no fraction here, so on average it reads half a second early. A
        // phone clock slightly ahead of the watch's must not add time to the timer.
        var elapsed = agoSeconds * 1000 + 500 - ms;
        if (elapsed < 0) {
            elapsed = 0;
        }

        _at = at;
        _ms = ms;
        _steps = steps as Array<Array>;
        _startedAt = nowTimer - elapsed;
        name = text(message["name"]);
        doneText = text(message["done"]);
        rest = message["rest"] != null;
        set = message["set"] instanceof Number ? message["set"] as Number : 0;
        local = message["local"] != null;
        phase = PHASE_RUNNING;
        index = stepAt(elapsed);
        if (index >= _steps.size()) {
            // Over within the rounding above.
            phase = PHASE_IDLE;
            index = 0;
            return CHANGE_NONE;
        }
        return CHANGE_STARTED;
    }

    //! Start one countdown now, from the watch. nowSeconds is the time of day, as in accept.
    function startHere(nowSeconds as Number, nowTimer as Number, seconds as Number, kind as Number, label as String, done as String, forSet as Number) as Void {
        _at = nowSeconds;
        _ms = 0;
        _steps = [[seconds, kind, 1, label]] as Array<Array>;
        _startedAt = nowTimer;
        name = "";
        doneText = done;
        rest = forSet == 0;
        set = forSet;
        local = true;
        index = 0;
        phase = PHASE_RUNNING;
    }

    function stop() as Void {
        phase = PHASE_IDLE;
        index = 0;
        set = 0;
        _at = -1;
        _ms = -1;
    }

    //! What accept needs to carry on with this timer after the app was closed; null when none runs.
    function saved() as Dictionary? {
        if (phase != PHASE_RUNNING) {
            return null;
        }
        var message = { "v" => PROTOCOL, "at" => _at, "ms" => _ms, "name" => name, "done" => doneText, "steps" => _steps } as Dictionary<String, Object>;
        if (rest) {
            message["rest"] = 1;
        }
        if (set != 0) {
            message["set"] = set;
        }
        if (local) {
            message["local"] = 1;
        }
        return message;
    }

    //! Whole seconds into the timer.
    function elapsedSeconds(nowTimer as Number) as Number {
        return (nowTimer - _startedAt) / 1000;
    }

    //! Move on to `now`, and say what happened since the last call.
    function advance(nowTimer as Number) as Event {
        if (phase != PHASE_RUNNING) {
            return EVENT_NONE;
        }
        var elapsed = nowTimer - _startedAt;
        var current = stepAt(elapsed);
        if (current == index) {
            return EVENT_NONE;
        }
        // Only the last boundary passed is worth announcing, and only if it was just now.
        var last = current - 1;
        var late = elapsed - endOf(last) > LATE_MS;
        var buzz = (_steps[last][2] as Number) != 0;
        index = current;
        if (current >= _steps.size()) {
            phase = PHASE_DONE;
            return late ? EVENT_NONE : EVENT_FINISHED;
        }
        return late || !buzz ? EVENT_NONE : EVENT_STEP;
    }

    //! Milliseconds left in the current step.
    function leftMs(nowTimer as Number) as Number {
        if (phase != PHASE_RUNNING) {
            return 0;
        }
        var left = endOf(index) - (nowTimer - _startedAt);
        return left > 0 ? left : 0;
    }

    //! Whole seconds left, as the phone shows them: 0:01 until the very end.
    function leftSeconds(nowTimer as Number) as Number {
        return (leftMs(nowTimer) + 999) / 1000;
    }

    //! How much of the current step is left, 1.0 down to 0.0.
    function leftFraction(nowTimer as Number) as Float {
        if (phase != PHASE_RUNNING) {
            return 0.0;
        }
        return leftMs(nowTimer).toFloat() / (stepSeconds(index) * 1000);
    }

    function label() as String {
        return phase == PHASE_RUNNING ? text(_steps[index][3]) : "";
    }

    function kind() as Number {
        return phase == PHASE_RUNNING ? _steps[index][1] as Number : KIND_SINGLE;
    }

    private function totalSeconds() as Number {
        return _steps.size() == 0 ? 0 : endOf(_steps.size() - 1) / 1000;
    }

    private function stepSeconds(i as Number) as Number {
        return _steps[i][0] as Number;
    }

    //! Milliseconds from the start of the timer to the end of step i.
    private function endOf(i as Number) as Number {
        var seconds = 0;
        for (var s = 0; s <= i; s++) {
            seconds += stepSeconds(s);
        }
        return seconds * 1000;
    }

    //! The step running `elapsed` ms in; the number of steps once all are over.
    private function stepAt(elapsed as Number) as Number {
        var end = 0;
        for (var i = 0; i < _steps.size(); i++) {
            end += stepSeconds(i) * 1000;
            if (elapsed < end) {
                return i;
            }
        }
        return _steps.size();
    }

    private function text(value as Object?) as String {
        return value instanceof String ? value : "";
    }
}
