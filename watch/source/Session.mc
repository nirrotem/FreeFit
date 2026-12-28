import Toybox.Application;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;
import Toybox.Time.Gregorian;
import Toybox.WatchUi;

//! What the buttons and swipes do, and what is on the screen because of them. Everything happens
//! here first and is told to the phone afterwards, so the rest starts under the thumb even when
//! the phone is asleep.
class Session {
    //! After a tick, how long the back button takes it back instead of leaving.
    private const UNDO_MS = 8000;
    //! A second press this soon is the same press.
    private const TWICE_MS = 1500;
    //! While resting, looking at other exercises falls back to the countdown after this.
    private const LOOK_MS = 10000;
    //! A timed set stopped sooner than this was a mis-press, as on the phone.
    private const MISPRESS_SECONDS = 5;

    private var _timer as TimerModel;
    private var _workout as WorkoutModel;
    private var _clock as Countdown;
    private var _link as PhoneLink;

    private var _looking as Number = -1;
    private var _lookedAt as Number = 0;
    private var _ticked as Boolean = false;
    private var _tickedAt as Number = 0;

    function initialize(timer as TimerModel, workout as WorkoutModel, clock as Countdown, link as PhoneLink) {
        _timer = timer;
        _workout = workout;
        _clock = clock;
        _link = link;
    }

    // ------------------------------------------------------------------ buttons and swipes

    //! The upper button: this set is done. A timed set starts its clock instead, and is done when
    //! that runs out or the button is pressed again.
    function press() as Void {
        if (_ticked && System.getTimer() - _tickedAt < TWICE_MS) {
            return;
        }
        if (_timer.phase == TimerModel.PHASE_RUNNING && !_timer.rest) {
            stopSetClock();
            return;
        }
        if (_workout.size() == 0) {
            return;
        }
        var e = looking();
        if (e < 0) {
            e = _workout.next();
        }
        var i = e < 0 ? -1 : _workout.setTurn(e);
        if (i < 0) {
            return;
        }
        var set = _workout.setId(e, i);
        var seconds = _workout.setSeconds(e, i);
        if (seconds > 0) {
            _looking = -1;
            _timer.startHere(Time.now().value(), System.getTimer(), seconds, TimerModel.KIND_WORK, _workout.name(e), "", set);
            keepTimer();
            _clock.confirm();
            _clock.changed();
        } else {
            _clock.confirm();
            tick(set, 0);
        }
    }

    //! The lower button. False when it has nothing to do here, which leaves the app.
    function back() as Boolean {
        if (looking() >= 0) {
            _looking = -1;
            WatchUi.requestUpdate();
            return true;
        }
        if (!canUndo()) {
            return false;
        }
        _workout.undo(Time.now().value());
        _ticked = false;
        if (_timer.rest) {
            _timer.stop();
        }
        keepTimer();
        keepPending();
        _link.push();
        _clock.confirm();
        _clock.changed();
        return true;
    }

    //! Look at the next (1) or previous (-1) exercise; the upper button then ticks that one.
    function move(step as Number) as Void {
        var n = _workout.size();
        if (n == 0 || (_timer.phase == TimerModel.PHASE_RUNNING && !_timer.rest)) {
            return;
        }
        var from = looking();
        var turn = _workout.next();
        if (from < 0) {
            from = turn < 0 ? 0 : turn;
        }
        _looking = (from + step + n) % n;
        if (_looking == turn && !resting()) {
            // Back where it started.
            _looking = -1;
        }
        _lookedAt = System.getTimer();
        WatchUi.requestUpdate();
    }

    // ------------------------------------------------------------------ for the screen

    //! The exercise being looked at instead of the one whose turn it is, or -1.
    function looking() as Number {
        if (_looking >= _workout.size() || (resting() && System.getTimer() - _lookedAt > LOOK_MS)) {
            _looking = -1;
        }
        return _looking;
    }

    function canUndo() as Boolean {
        return _ticked && _workout.canUndo() && System.getTimer() - _tickedAt < UNDO_MS;
    }

    function resting() as Boolean {
        return _timer.phase == TimerModel.PHASE_RUNNING && _timer.rest;
    }

    // ------------------------------------------------------------------ what else happens

    //! A timer ran out (see Countdown).
    function timerFinished() as Void {
        if (_timer.set != 0) {
            tick(_timer.set, 0);
        } else {
            keepTimer();
        }
    }

    //! A workout came from the phone.
    function planArrived(message as Dictionary) as Void {
        if (_workout.accept(message)) {
            Store.save("plan", message);
            keepPending();
        }
    }

    //! A timer came from the phone, or was stopped there.
    function timerArrived() as Void {
        keepTimer();
    }

    //! Pick up where the app was closed, without waiting for the phone (which may be asleep).
    function restore() as Void {
        var pending = Store.load("pending");
        if (pending instanceof Array) {
            _workout.restorePending(pending as Array<Array<Number> >);
        }
        var plan = Store.load("plan");
        var now = Gregorian.info(Time.now(), Time.FORMAT_SHORT);
        var today = (now.year as Number) * 10000 + (now.month as Number) * 100 + (now.day as Number);
        if (plan instanceof Dictionary && (plan as Dictionary)["day"] == today) {
            _workout.accept(plan);
        }
        _timer.accept(Store.load("timer"), Time.now().value(), System.getTimer());
    }

    private function stopSetClock() as Void {
        var set = _timer.set;
        if (set == 0) {
            // An interval or a stretch: those are run from the phone.
            return;
        }
        var done = _timer.elapsedSeconds(System.getTimer());
        if (done >= MISPRESS_SECONDS) {
            _timer.stop();
            _clock.confirm();
            tick(set, done);
        } else if (_timer.local) {
            _timer.stop();
            keepTimer();
            _clock.changed();
        }
    }

    private function tick(set as Number, seconds as Number) as Void {
        if (_workout.exerciseOf(set) < 0) {
            return;
        }
        var at = Time.now().value();
        var kind = _workout.tick(set, at, seconds);
        var rest = _workout.restSeconds(kind);
        if (rest > 0) {
            // Worded as on the phone (src/workout/session.ts).
            var label = kind == WorkoutModel.REST_SUPERSET ? "Superset rest" : "Rest";
            var done = kind == WorkoutModel.REST_SUPERSET ? "Superset rest over" : (kind == WorkoutModel.REST_FINAL ? "Next exercise" : "Time is up");
            _timer.startHere(at, System.getTimer(), rest, TimerModel.KIND_SINGLE, label, done, 0);
        }
        _looking = -1;
        _ticked = true;
        _tickedAt = System.getTimer();
        keepTimer();
        keepPending();
        _link.push();
        _clock.changed();
    }

    private function keepTimer() as Void {
        Store.save("timer", _timer.saved());
    }

    private function keepPending() as Void {
        Store.save("pending", _workout.pending());
    }
}

//! What outlives the app being closed. Losing it costs little, so it never gets in the way.
module Store {
    (:live)
    function save(key as String, value as Object?) as Void {
        try {
            if (value == null) {
                Application.Storage.deleteValue(key);
            } else {
                Application.Storage.setValue(key, value as Application.PropertyValueType);
            }
        } catch (e) {
        }
    }

    (:live)
    function load(key as String) as Object? {
        try {
            return Application.Storage.getValue(key) as Object?;
        } catch (e) {
            return null;
        }
    }

    (:demo)
    function save(key as String, value as Object?) as Void {
    }

    (:demo)
    function load(key as String) as Object? {
        return null;
    }
}
