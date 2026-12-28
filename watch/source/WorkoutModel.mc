import Toybox.Lang;

//! The day's workout as the phone last sent it (watchPlan in src/domain/watchMessages.ts), and the
//! sets ticked on the watch since. No clock, screen or radio of its own, so it can be tested.
//!
//! A tick counts here at once. It also waits in `pending` until a plan from the phone says it has
//! been counted there (`ack`), and is laid over any plan that comes before that.
class WorkoutModel {
    static const PROTOCOL = 2;

    //! Which rest follows a set: see restKindFor in src/domain/ordering.ts.
    enum RestKind {
        REST_SET,
        REST_SUPERSET,
        REST_FINAL,
    }

    // An exercise: [name, superset group or 0, the three rests in RestKind's order, sets].
    private const NAME = 0;
    private const GROUP = 1;
    private const RESTS = 2;
    private const SETS = 5;
    // A set: [id, done, "80 kg x 8", seconds if it is timed].
    private const ID = 0;
    private const DONE = 1;
    private const TEXT = 2;
    private const SECONDS = 3;

    private var _exercises as Array<Array> = [] as Array<Array>;
    private var _day as Number = 0;
    //! The exercise a set was ticked in last, on either side. -1 before the first.
    private var _last as Number = -1;
    //! [action id, 1 tick or 0 untick, set, at, seconds or 0, day] each, oldest first.
    private var _pending as Array<Array<Number> > = [] as Array<Array<Number> >;
    private var _lastAction as Number = 0;
    //! The set ticked here last, which undo takes back. 0 when there is none.
    private var _undoable as Number = 0;

    function initialize() {
    }

    // ------------------------------------------------------------------ the phone

    //! Take a plan from the phone. False when it isn't one.
    function accept(data as Object?) as Boolean {
        if (!(data instanceof Dictionary)) {
            return false;
        }
        var message = data as Dictionary;
        var exercises = message["ex"];
        var day = message["day"];
        var ack = message["ack"];
        var last = message["last"];
        if (!(exercises instanceof Array) || !(day instanceof Number) || !(ack instanceof Number) || !(last instanceof Number)) {
            return false;
        }
        _exercises = exercises as Array<Array>;
        _day = day as Number;
        _last = (last as Number) < _exercises.size() ? last as Number : -1;

        var waiting = [] as Array<Array<Number> >;
        for (var i = 0; i < _pending.size(); i++) {
            var action = _pending[i];
            if (action[0] <= (ack as Number)) {
                continue;
            }
            waiting.add(action);
            if (action[5] == _day) {
                mark(action[2], action[1]);
            }
        }
        _pending = waiting;
        if ((ack as Number) > _lastAction) {
            _lastAction = ack as Number;
        }
        return true;
    }

    //! What the phone hasn't counted yet.
    function pending() as Array<Array<Number> > {
        return _pending;
    }

    //! After the app was closed: what was still waiting then. Before accept.
    function restorePending(actions as Array<Array<Number> >) as Void {
        _pending = actions;
        if (actions.size() > 0) {
            _lastAction = actions[actions.size() - 1][0];
        }
    }

    // ------------------------------------------------------------------ ticking

    //! Mark a set done; `at` in seconds since 1970, `seconds` those done of a timed set that was
    //! stopped early, else 0. Returns which rest follows.
    function tick(set as Number, at as Number, seconds as Number) as RestKind {
        mark(set, 1);
        act(1, set, at, seconds);
        _undoable = set;
        return restAfter(_last);
    }

    function canUndo() as Boolean {
        return _undoable != 0;
    }

    //! Take the last tick back. Afterwards it is that set's turn again.
    function undo(at as Number) as Void {
        if (_undoable == 0) {
            return;
        }
        mark(_undoable, 0);
        act(0, _undoable, at, 0);
        _undoable = 0;
    }

    private function act(kind as Number, set as Number, at as Number, seconds as Number) as Void {
        // The time makes ids that keep growing even if the app is installed afresh.
        _lastAction = at > _lastAction ? at : _lastAction + 1;
        _pending.add([_lastAction, kind, set, at, seconds, _day] as Array<Number>);
    }

    private function mark(set as Number, done as Number) as Void {
        var e = exerciseOf(set);
        if (e < 0) {
            return;
        }
        var all = sets(e);
        for (var i = 0; i < all.size(); i++) {
            if (all[i][ID] == set) {
                all[i][DONE] = done;
            }
        }
        _last = e;
    }

    //! `final` when every set of the exercise, or of all in its superset, is done.
    private function restAfter(e as Number) as RestKind {
        if (e < 0) {
            return REST_SET;
        }
        if (turnIn(e) < 0) {
            return REST_FINAL;
        }
        return partners(e) > 1 ? REST_SUPERSET : REST_SET;
    }

    //! How long that rest is, in seconds, after the set ticked last.
    function restSeconds(kind as RestKind) as Number {
        return _last < 0 ? 0 : _exercises[_last][RESTS + (kind as Number)] as Number;
    }

    // ------------------------------------------------------------------ whose turn

    //! The exercise to do now: the one under way (its superset partner in turn), else the first
    //! after it with sets left, starting over at the top. -1 when all is done.
    function next() as Number {
        if (_last >= 0) {
            var stay = turnIn(_last);
            if (stay >= 0) {
                return stay;
            }
        }
        return firstFrom(_last);
    }

    //! What comes after `e` is through: its partner in a superset, else the next with sets left.
    function following(e as Number) as Number {
        var group = groupOf(e);
        if (group != 0) {
            for (var i = 0; i < _exercises.size(); i++) {
                if (i != e && groupOf(i) == group && setTurn(i) >= 0) {
                    return i;
                }
            }
        }
        var after = firstFrom(e);
        return after == e ? -1 : after;
    }

    private function firstFrom(e as Number) as Number {
        var n = _exercises.size();
        for (var i = 1; i <= n; i++) {
            var candidate = (e + i) % n;
            if (setTurn(candidate) >= 0) {
                return turnIn(candidate);
            }
        }
        return -1;
    }

    //! In the superset `e` belongs to (or just `e`): the one with the fewest sets done that has
    //! some left. -1 when none has.
    private function turnIn(e as Number) as Number {
        var group = groupOf(e);
        if (group == 0) {
            return setTurn(e) >= 0 ? e : -1;
        }
        var best = -1;
        for (var i = 0; i < _exercises.size(); i++) {
            if (groupOf(i) == group && setTurn(i) >= 0 && (best < 0 || doneCount(i) < doneCount(best))) {
                best = i;
            }
        }
        return best;
    }

    private function partners(e as Number) as Number {
        var group = groupOf(e);
        if (group == 0) {
            return 1;
        }
        var n = 0;
        for (var i = 0; i < _exercises.size(); i++) {
            if (groupOf(i) == group) {
                n++;
            }
        }
        return n;
    }

    // ------------------------------------------------------------------ reading it

    //! Number of exercises; 0 when there is no workout.
    function size() as Number {
        return _exercises.size();
    }

    function day() as Number {
        return _day;
    }

    function name(e as Number) as String {
        return _exercises[e][NAME] as String;
    }

    function setCount(e as Number) as Number {
        return sets(e).size();
    }

    function doneCount(e as Number) as Number {
        var all = sets(e);
        var n = 0;
        for (var i = 0; i < all.size(); i++) {
            if (all[i][DONE] == 1) {
                n++;
            }
        }
        return n;
    }

    //! Index of the first set of `e` that isn't done, or -1.
    function setTurn(e as Number) as Number {
        var all = sets(e);
        for (var i = 0; i < all.size(); i++) {
            if (all[i][DONE] != 1) {
                return i;
            }
        }
        return -1;
    }

    function setId(e as Number, i as Number) as Number {
        return sets(e)[i][ID] as Number;
    }

    //! "80 kg x 8"
    function setText(e as Number, i as Number) as String {
        return sets(e)[i][TEXT] as String;
    }

    //! How long a timed set takes; 0 for one that is counted.
    function setSeconds(e as Number, i as Number) as Number {
        return sets(e)[i][SECONDS] as Number;
    }

    //! The exercise a set belongs to, or -1.
    function exerciseOf(set as Number) as Number {
        for (var e = 0; e < _exercises.size(); e++) {
            var all = sets(e);
            for (var i = 0; i < all.size(); i++) {
                if (all[i][ID] == set) {
                    return e;
                }
            }
        }
        return -1;
    }

    private function sets(e as Number) as Array<Array> {
        return _exercises[e][SETS] as Array<Array>;
    }

    private function groupOf(e as Number) as Number {
        return _exercises[e][GROUP] as Number;
    }
}
